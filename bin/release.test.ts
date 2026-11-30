// @vitest-environment node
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

  it('stops without pushing when main has commits staging cannot fast-forward to', () => {
    mergeIntoStaging('12-the-thing')
    // A squash-merged release: main gets a new commit, and staging is not its ancestor.
    sb.commit('feat: the thing, squashed (#99)')
    sb.git(['push', '--quiet', 'origin', 'main'])
    const stagingBefore = sb.originSha('staging')

    const r = sb.run('release')

    expect(r.status).not.toBe(0)
    expect(r.out).toContain('feat: work on 12-the-thing')
    expect(sb.originSha('staging')).toBe(stagingBefore)
    expect(prCreates()).toEqual([])
  })
})
