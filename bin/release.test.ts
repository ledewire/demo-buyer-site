// @vitest-environment node
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sandbox, type Sandbox } from './sandbox'

let sb: Sandbox
let pr = 20

beforeEach(() => {
  sb = sandbox()
})

afterEach(() => {
  // Whatever else a test checks, a release is never merged by the script.
  expect(sb.calls().filter((c) => c.startsWith('gh pr merge'))).toEqual([])
  sb.cleanup()
})

/** Merge branch $name into staging the way GitHub's merge button does, and push it. */
function mergeIntoStaging(name: string) {
  sb.git(['checkout', '--quiet', 'staging'])
  sb.git(['checkout', '--quiet', '-B', name])
  sb.commit(`feat: work on ${name}`)
  sb.git(['checkout', '--quiet', 'staging'])
  sb.git([
    'merge',
    '--quiet',
    '--no-ff',
    '-m',
    `Merge pull request #${pr++} from acme/${name}`,
    name,
  ])
  sb.git(['push', '--quiet', 'origin', 'staging'])
  sb.git(['checkout', '--quiet', 'main'])
}

/** A human merging the release PR with a merge commit. */
function mergeReleaseIntoMain() {
  sb.git(['checkout', '--quiet', 'main'])
  sb.git([
    'merge',
    '--quiet',
    '--no-ff',
    '-m',
    'Merge pull request #99 from acme/staging',
    'staging',
  ])
  sb.git(['push', '--quiet', 'origin', 'main'])
}

/** Commit `content` to `file` on the branch checked out in the primary checkout. */
function commitFile(file: string, content: string, message: string) {
  writeFileSync(path.join(sb.repo, file), content)
  sb.git(['add', file])
  sb.git(['commit', '--quiet', '-m', message])
}

/** A hotfix merged straight into main, touching a file staging never does. */
function hotfixOnMain() {
  sb.git(['checkout', '--quiet', 'main'])
  commitFile('HOTFIX.md', 'fixed\n', 'fix: hotfix straight to main')
  sb.git(['push', '--quiet', 'origin', 'main'])
}

/** A release merge commit on main that staging never got back: it changes no files. */
function unsyncedReleaseOnMain() {
  sb.git(['checkout', '--quiet', 'main'])
  sb.git(['commit', '--quiet', '--allow-empty', '-m', 'Merge pull request #98 from acme/staging'])
  sb.git(['push', '--quiet', 'origin', 'main'])
}

const checksPass = () => sb.stub('check_runs', 'ci\tcompleted\tsuccess\nlint\tcompleted\tskipped\n')
const prCreates = () => sb.calls().filter((c) => c.startsWith('gh pr create'))
const prEdits = () => sb.calls().filter((c) => c.startsWith('gh pr edit'))

describe('bin/release', () => {
  it('refuses when staging has nothing main does not', () => {
    checksPass()

    const r = sb.run('release')

    expect(r.status).not.toBe(0)
    expect(r.out).toContain('nothing to release')
    expect(prCreates()).toEqual([])
  })

  it.each([
    ['still running', 'ci\tin_progress\t\n', 'ci: in_progress'],
    ['failed', 'ci\tcompleted\tsuccess\ntest\tcompleted\tfailure\n', 'test: completed (failure)'],
    ['absent', '', 'no CI checks have reported'],
  ])('opens no PR when the staging tip checks are %s', (_, runs, why) => {
    mergeIntoStaging('12-the-thing')
    sb.stub('check_runs', runs)

    const r = sb.run('release')

    expect(r.status).not.toBe(0)
    expect(r.out).toContain(why)
    expect(r.out).toContain(`(${sb.originSha('staging').slice(0, 7)})`)
    expect(prCreates()).toEqual([])
    expect(prEdits()).toEqual([])
  })

  it('asks GitHub about the staging tip, not some other commit', () => {
    mergeIntoStaging('12-the-thing')
    checksPass()

    sb.run('release')

    const api = sb.calls().filter((c) => c.startsWith('gh api'))
    expect(api).toHaveLength(1)
    expect(api[0]).toContain(`repos/acme/demo/commits/${sb.originSha('staging')}/check-runs`)
  })

  it('opens a staging → main PR listing each merged issue branch once, closing nothing', () => {
    mergeIntoStaging('12-the-thing')
    mergeIntoStaging('15-another-thing')
    mergeIntoStaging('12-the-thing') // a follow-up PR from the same branch
    checksPass()

    const r = sb.run('release')

    expect(r.status, r.out).toBe(0)
    expect(prCreates()).toHaveLength(1)
    expect(prCreates()[0]).toContain('--base main --head staging')
    const body = sb.read('pr_body')
    expect(body.match(/^- #12\b.*$/gm)).toEqual(['- #12 `12-the-thing`'])
    expect(body.match(/^- #15\b.*$/gm)).toEqual(['- #15 `15-another-thing`'])
    expect(body).not.toMatch(/(closes|fixes|resolves) #/i)
    expect(r.out).toContain('https://github.com/acme/demo/pull/1')
  })

  it('updates the open release PR instead of opening a second', () => {
    mergeIntoStaging('12-the-thing')
    checksPass()
    sb.stub('pr_state', 'OPEN')

    const r = sb.run('release')

    expect(r.status, r.out).toBe(0)
    expect(prCreates()).toEqual([])
    expect(prEdits()).toHaveLength(1)
    expect(prEdits()[0]).toContain('https://github.com/acme/demo/pull/1')
    expect(sb.read('pr_body')).toContain('- #12 `12-the-thing`')
  })

  it('fast-forwards staging to main after a merge-commit release', () => {
    mergeIntoStaging('12-the-thing')
    mergeReleaseIntoMain()
    const stagingBefore = sb.originSha('staging')

    const r = sb.run('release')

    expect(r.status, r.out).toBe(0)
    expect(sb.originSha('staging')).toBe(sb.originSha('main'))
    // A fast-forward: the old staging tip is still in staging's history.
    expect(
      sb.git(
        ['--git-dir', sb.origin, 'merge-base', '--is-ancestor', stagingBefore, 'staging'],
        sb.root,
      ),
    ).toBe('')
    expect(prCreates()).toEqual([])
  })

  describe('when main and staging have diverged', () => {
    it.each([
      ['an unsynced release merge', unsyncedReleaseOnMain],
      ['a hotfix', hotfixOnMain],
    ])('opens the release PR when main has %s and staging merges cleanly', (_, onMain) => {
      onMain()
      const mainOnly = sb.originSha('main').slice(0, 7)
      mergeIntoStaging('12-the-thing')
      checksPass()
      const stagingBefore = sb.originSha('staging')
      const mainBefore = sb.originSha('main')

      const r = sb.run('release')

      expect(r.status, r.out).toBe(0)
      expect(prCreates()).toHaveLength(1)
      expect(prCreates()[0]).toContain('--base main --head staging')
      const body = sb.read('pr_body')
      expect(body).toContain('- #12 `12-the-thing`')
      expect(body).toMatch(/^## .*main.*$/m)
      expect(body).toContain(mainOnly)
      expect(sb.originSha('staging')).toBe(stagingBefore)
      expect(sb.originSha('main')).toBe(mainBefore)
    })

    it('stops without a PR or a push when staging does not merge cleanly into main', () => {
      sb.git(['checkout', '--quiet', 'main'])
      commitFile('README.md', 'main says this\n', 'fix: hotfix README on main')
      sb.git(['push', '--quiet', 'origin', 'main'])
      sb.git(['checkout', '--quiet', 'staging'])
      sb.git(['reset', '--quiet', '--hard', 'origin/staging'])
      commitFile('README.md', 'staging says that\n', 'docs: README on staging')
      sb.git(['push', '--quiet', 'origin', 'staging'])
      sb.git(['checkout', '--quiet', 'main'])
      checksPass()
      const stagingBefore = sb.originSha('staging')
      const mainBefore = sb.originSha('main')

      const r = sb.run('release')

      expect(r.status).not.toBe(0)
      expect(r.out).toContain('README.md')
      expect(r.out).toContain('origin/main')
      expect(r.out).toContain('fix: hotfix README on main')
      expect(prCreates()).toEqual([])
      expect(prEdits()).toEqual([])
      expect(sb.originSha('staging')).toBe(stagingBefore)
      expect(sb.originSha('main')).toBe(mainBefore)
    })

    it('opens no PR when the staging tip checks have not passed', () => {
      hotfixOnMain()
      mergeIntoStaging('12-the-thing')
      sb.stub('check_runs', 'ci\tcompleted\tfailure\n')

      const r = sb.run('release')

      expect(r.status).not.toBe(0)
      expect(r.out).toContain('ci: completed (failure)')
      expect(prCreates()).toEqual([])
      expect(prEdits()).toEqual([])
    })
  })
})
