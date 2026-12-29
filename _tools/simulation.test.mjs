import test from 'node:test'
import assert from 'node:assert/strict'
import {
    artifactLimit, exportSimulation, importSimulation, runSimulation, scenarios,
    simulationTrace, walkSeed
} from '../js/simulation-engine.js'
import {cap, inspectStory, pathId} from '../js/simulation-graph.js'
import {storyboard} from '../js/simulation-stories.js'
import {tracePacket} from '../js/run-inspector.js'

const variants = scenarios.flatMap(story => story.fixes.flatMap(fix =>
    (fix.id === 'pause' ? ['pending', 'east', 'west'] : ['pending']).map(decision =>
        ({scenario: story.id, fix: fix.id, decision}))))
const branch = (result, id) => result.branches.find(item => item.id === id)
const step = (trace, id) => trace.steps.find(item => item.id === id)
const item = 'Stamp card'
const seal = 'Lighthouse seal'
const token = 'Bell token'

test('The shortest failing route rejects the seal with no change in location or inventory', () => {
    const result = runSimulation()
    const failure = result.before.shortestFailure
    assert.equal(result.story.id, 'stamp')
    assert.equal(result.options.seed, 42)
    assert.equal(result.options.trials, 24)
    assert.equal(failure.status, 'violation')
    assert.equal(failure.seed, null)
    assert.equal(pathId(failure), 'shortcut.stairs.stamp')
    assert.deepEqual(failure.steps.map(s => [s.before.scene, s.after.scene]), [
        ['gate', 'landing'], ['landing', 'press'], ['press', 'press']
    ])
    const press = failure.steps.at(-1)
    assert.equal(press.before.status, 'active')
    assert.equal(press.after.status, 'violation')
    assert.equal(press.before.key, press.after.key)
    assert.deepEqual(press.before.items, [])
    assert.deepEqual(press.after.items, [])
    assert.match(press.problem, /without a stamp card/)
    assert.equal(press.problem, failure.reason)
    assert.equal(branch(result.before, 'stamp').attempts, 24)
    assert.deepEqual(walkSeed(result, 'after', 42), {...failure, seed: 42})
    assert.equal(result.comparison.fixed, false)
    assert.deepEqual(result.before, result.after)
})

test('Breadth-first search finds the counterexample when a single sampled visitor misses it', () => {
    const result = runSimulation({seed: 682, trials: 1})
    const {before} = result
    assert.equal(pathId(walkSeed(result, 'before', 682)), 'card.walk.stamp.mail')
    assert.deepEqual(before.stats, {completed: 1, violations: 0, review: 0, limited: 0, deadEnds: 0})
    assert.deepEqual(before.coverage, {hit: 4, total: 10})
    assert.equal(before.paths.hit, 1)
    assert.equal(pathId(before.shortestFailure), 'shortcut.stairs.stamp')
    assert.ok(before.paths.untested.some(path => path.id === pathId(before.shortestFailure)))
    assert.deepEqual(before.states.filter(s => s.scene === 'press').map(s => s.items), [
        [], [item], [token, item]
    ])
    assert.equal(before.states.length, 12)
    assert.ok(before.states.every(s => s.status !== 'violation'))
    assert.deepEqual(before.deadEnds, [])
    assert.deepEqual(before.cycles, ['Watch another ferry'])
    assert.equal(branch(before, 'ring').reachable, true)
    assert.equal(branch(before, 'ring').attempts, 0)
})

test('Closing the shortcut repairs the item check but loses complete ribbon routes', () => {
    const result = runSimulation({fix: 'close'})
    const {before, after, comparison} = result
    assert.deepEqual(before.stats, {completed: 17, violations: 7, review: 0, limited: 0, deadEnds: 0})
    assert.equal(after.stats.completed, 24)
    assert.equal(after.shortestFailure, null)
    assert.equal(comparison.fixed, true)
    assert.equal(comparison.lostPaths, 5) // Zero through four waits followed by the ribbon route.
    assert.deepEqual(comparison.lostEndings, ['Blue ribbon'])
    assert.deepEqual(comparison.changedEndings, [523687, 361519, 675706, 304080])
    assert.deepEqual(comparison.regressedSeeds, [])
    assert.equal(comparison.repairedSeeds.length, 7)
    const lost = comparison.shortestLost
    assert.equal(pathId(lost), 'shortcut.ring.return.walk.stamp.prize')
    assert.equal(lost.ending, 'Blue ribbon')
    assert.deepEqual(step(lost, 'ring').after.items, [token])
    assert.deepEqual(step(lost, 'return').after.items, [token, item])
    assert.deepEqual(step(lost, 'stamp').after.items, [token, seal, item])
    assert.deepEqual(step(lost, 'prize').after.items, ['Blue ribbon'])
    assert.equal(walkSeed(result, 'before', 523687).ending, 'Blue ribbon')
    assert.equal(walkSeed(result, 'after', 523687).ending, 'Card mailed')
    assert.deepEqual(after.coverage, {hit: 4, total: 4})
    assert.deepEqual(after.paths, {hit: 1, total: 1, untested: []})
    assert.equal(after.states.length, 5)
    assert.deepEqual(after.cycles, [])
    assert.deepEqual(after.unreachable, ['stairs', 'ring', 'wait', 'return', 'prize'].map(id => branch(after, id).label))
    assert.deepEqual(after.disabled, ['shortcut', 'spare'].map(id => branch(after, id).label))
    assert.equal(branch(after, 'ring').enabled, true)
    assert.equal(branch(after, 'ring').reachable, false)
    assert.equal(branch(after, 'shortcut').enabled, false)
})

test('A spare is an explicit action limited to visitors who arrived without a card', () => {
    const result = runSimulation({fix: 'spare'})
    const {before, after, comparison} = result
    assert.deepEqual(before.coverage, {hit: 10, total: 10})
    assert.deepEqual(after.coverage, {hit: 11, total: 11})
    assert.deepEqual(after.stats, {completed: 24, violations: 0, review: 0, limited: 0, deadEnds: 0})
    assert.equal(after.shortestFailure, null)
    assert.equal(comparison.fixed, true)
    assert.equal(comparison.shortestLost, null)
    assert.equal(comparison.lostPaths, 0)
    assert.deepEqual(comparison.lostEndings, [])
    assert.deepEqual(comparison.changedEndings, [])
    assert.deepEqual(comparison.regressedSeeds, [])
    assert.deepEqual(comparison.repairedSeeds, [42, 209500, 314229, 733145, 152061, 885164, 199351])
    assert.equal(branch(after, 'spare').attempts, 7)
    assert.deepEqual(after.cycles, ['Watch another ferry'])
    assert.equal(pathId(after.example), 'shortcut.stairs.spare.stamp.mail')
    const spare = step(after.example, 'spare')
    assert.equal(spare.before.scene, spare.after.scene)
    assert.notEqual(spare.before.key, spare.after.key)
    assert.deepEqual(spare.before.items, [])
    assert.deepEqual(spare.after.items, [item])
    assert.deepEqual(step(after.example, 'mail').before.items, [seal, item])
    assert.deepEqual(step(after.example, 'mail').after.items, [])
    for (const seed of result.seeds) {
        const original = walkSeed(result, 'before', seed)
        const selected = walkSeed(result, 'after', seed)
        assert.deepEqual(step(selected, 'stamp').before.items.includes(item), true)
        assert.equal(Boolean(step(selected, 'spare')), original.status === 'violation')
        if (original.status === 'completed') assert.deepEqual(original, selected)
    }
})

test('Branch coverage can be complete while seeded walks sample only five of twenty paths', () => {
    for (const fix of ['original', 'spare']) {
        const result = runSimulation({fix})
        const {report, paths} = inspectStory(storyboard(result.options), result.seeds)
        const visited = new Set(result.seeds.map(seed => pathId(walkSeed(result, 'after', seed))))
        const missed = new Set(report.paths.untested.map(path => path.id))
        assert.equal(report.coverage.hit, report.coverage.total)
        assert.equal(report.paths.hit, 5)
        assert.equal(report.paths.total, 20)
        assert.equal(missed.size, 15)
        assert.equal(visited.size, 5)
        assert.deepEqual(visited.intersection(missed), new Set())
        // The direct desk route, stairs and bell after 0..8 waits, then 9 waits.
        const expected = new Set(['card.walk.stamp.mail', 'shortcut' + '.wait'.repeat(9)])
        for (let waits = 0; waits < 9; waits++) {
            const approach = ['shortcut', ...Array(waits).fill('wait')]
            const stairs = fix === 'spare' ? ['stairs', 'spare', 'stamp', 'mail'] : ['stairs', 'stamp']
            for (const choice of [stairs, ['ring', 'return', 'walk', 'stamp', 'prize']]) {
                expected.add([...approach, ...choice].slice(0, 10).join('.'))
            }
        }
        assert.deepEqual(visited.union(missed), expected)
        const count = status => paths.filter(p => p.status === status).length
        assert.equal(count('completed'), fix === 'spare' ? 12 : 6)
        assert.equal(count('violation'), fix === 'spare' ? 0 : 8)
        assert.equal(count('limit'), fix === 'spare' ? 8 : 6)
    }
})

test('Every bounded festival path has a reproducible seed, including the longest waits', () => {
    // First seeds found by visiting 0 through 999999 in order. The fixtures
    // exercise all routes once each, so their frequencies carry no meaning.
    const seeds = [0, 1, 5, 6, 7, 16, 28, 29, 51, 304, 514, 625, 682, 2001, 2058, 2433, 7701, 9896, 30778, 56221]
    for (const fix of ['original', 'spare']) {
        const {report, sampled} = inspectStory(storyboard({scenario: 'stamp', fix}), seeds)
        assert.deepEqual(report.paths, {hit: 20, total: 20, untested: []})
        assert.equal(new Set(sampled.map(pathId)).size, 20)
        assert.equal(report.stats.violations, fix === 'original' ? 8 : 0)
        assert.equal(report.stats.limited, fix === 'original' ? 6 : 8)
        assert.equal(report.stats.completed, fix === 'original' ? 6 : 12)
    }
})

test('The tenth action may complete, violate or reach a limit with choices left', () => {
    for (const [seed, original, selected] of [
        [2058, 'completed', 'completed'], [304, 'limit', 'limit'],
        [7701, 'violation', 'limit'], [111094, 'limit', 'limit']
    ]) {
        const result = runSimulation({seed, trials: 1, fix: 'spare'})
        const before = walkSeed(result, 'before', seed)
        const after = walkSeed(result, 'after', seed)
        assert.equal(before.status, original)
        assert.equal(after.status, selected)
        assert.equal(before.steps.length, 10)
        assert.equal(after.steps.length, 10)
        assert.equal(result.after.stats.deadEnds, 0)
        assert.equal(result.after.stats.limited, Number(selected === 'limit'))
        assert.deepEqual(result.comparison.repairedSeeds, [])
        if (seed === 111094) {
            assert.equal(branch(result.after, 'wait').attempts, 9)
            assert.deepEqual(result.after.coverage, {hit: 2, total: 11})
        }
    }
})

test('Two doors satisfy the literal clues and the formal inventory check independently', () => {
    const result = runSimulation({scenario: 'directions'})
    assert.equal(result.advice.ambiguous, true)
    assert.deepEqual(result.advice.doors.map(d => [d.matches, d.total]), [
        [['striped', 'steps'], 2], [['striped', 'steps'], 2]
    ])
    assert.equal(result.after.shortestFailure, null)
    assert.equal(result.after.stats.completed, 24)
    assert.equal(branch(result.after, 'east').attempts, 11)
    assert.equal(branch(result.after, 'west').attempts, 13)
    assert.deepEqual(result.after.coverage, {hit: 3, total: 3})
    assert.deepEqual(result.after.endings, ['East studio', 'West booth'])
    assert.equal(result.comparison.fixed, false)
    for (const seed of result.seeds) {
        const handoff = walkSeed(result, 'after', seed).steps[1]
        assert.deepEqual(handoff.before.items, ['Folded map'])
        assert.deepEqual(handoff.after.items, [])
        assert.equal(handoff.reviewer, null)
        assert.equal(handoff.problem, null)
    }
})

test('Review happens before delivery. Either explicit author choice resumes the same seeds', () => {
    const pending = runSimulation({scenario: 'directions', fix: 'pause'})
    assert.equal(pending.after.stats.review, 24)
    assert.equal(pending.after.stats.completed, 0)
    assert.equal(pending.after.stats.violations, 0)
    assert.equal(pathId(pending.after.example), 'collect.ask')
    assert.equal(pending.after.example.status, 'review')
    assert.deepEqual(pending.after.example.steps[1].before.items, ['Folded map'])
    assert.deepEqual(pending.after.example.steps[1].after.items, ['Folded map'])
    assert.deepEqual(pending.after.deadEnds, [])
    assert.deepEqual(pending.comparison.regressedSeeds, pending.seeds)
    for (const decision of ['east', 'west']) {
        const result = runSimulation({...pending.options, decision})
        assert.deepEqual(result.seeds, pending.seeds)
        assert.deepEqual(result.advice, pending.advice)
        assert.equal(result.after.stats.completed, 24)
        assert.equal(result.after.stats.review, 0)
        assert.deepEqual(result.comparison.regressedSeeds, [])
        assert.equal(result.comparison.changedEndings.length, decision === 'east' ? 13 : 11)
        assert.equal(result.comparison.lostPaths, 1)
        for (const seed of result.seeds) {
            const handoff = walkSeed(result, 'after', seed).steps[1]
            assert.equal(handoff.id, decision)
            assert.match(handoff.reviewer, /Author chose/)
        }
    }
    assert.equal(pending.options.decision, 'pending')
    assert.equal(pending.after.stats.review, 24)
})

test('Changing one clue resolves a lexical tie without asserting a human preference', () => {
    const result = runSimulation({scenario: 'directions', fix: 'rewrite'})
    assert.match(result.advice.instruction, /compass/)
    assert.equal(result.advice.ambiguous, false)
    assert.deepEqual(result.advice.doors.map(d => [d.matches.length, d.total]), [[3, 3], [2, 3]])
    assert.equal(result.after.shortestFailure, null)
    assert.equal(result.comparison.fixed, false)
    assert.deepEqual(result.after.endings, ['East studio'])
    assert.deepEqual(result.comparison.lostEndings, ['West booth'])
    assert.equal(result.comparison.changedEndings.length, 13)
    assert.equal(result.after.example.steps.at(-1).reviewer, null)
})

// An independent integer implementation checks the exact generator, draw
// order and branch count of each paired visitor without calling lab helpers.
function referenceWalk({scenario, fix, decision}, seed) {
    let state = BigInt(seed)
    const choose = count => {
        state = (1664525n * state + 1013904223n) % 4294967296n
        return Number(state * BigInt(count) / 4294967296n)
    }
    if (scenario === 'directions') {
        if (fix === 'pause') return 'collect.' + (decision === 'pending' ? 'ask' : decision)
        return fix === 'rewrite' || choose(2) === 0 ? 'collect.east' : 'collect.west'
    }
    if (fix === 'close' || choose(2) === 1) return 'card.walk.stamp.mail'
    const actions = ['shortcut']
    while (actions.length < 10) {
        const choice = choose(3)
        if (choice === 2) actions.push('wait')
        else if (choice === 1) actions.push('ring', 'return', 'walk', 'stamp', 'prize')
        else if (fix === 'spare') actions.push('stairs', 'spare', 'stamp', 'mail')
        else actions.push('stairs', 'stamp')
        if (choice !== 2) break
    }
    return actions.slice(0, 10).join('.')
}

test('Independent integer draws reproduce every paired walk across controls and seed wraparound', () => {
    for (const options of variants) {
        const run = runSimulation({...options, seed: 999999, trials: 64})
        assert.equal(run.seeds.length, 64)
        assert.equal(new Set(run.seeds).size, 64)
        for (const side of ['before', 'after']) {
            const current = side === 'before' ? {...options, fix: 'original', decision: 'pending'} : options
            const report = run[side]
            assert.equal(Object.values(report.stats).reduce((a, b) => a + b), run.options.trials)
            assert.equal(report.paths.hit + report.paths.untested.length, report.paths.total)
            assert.equal(report.branches.reduce((sum, b) => sum + b.attempts, 0),
                report.samples.reduce((sum, sample) => sum + sample.steps, 0))
            run.seeds.forEach((seed, i) => {
                assert.equal(seed, (999999 + 104729 * i) % 1000000)
                const trace = walkSeed(run, side, seed)
                assert.equal(pathId(trace), referenceWalk(current, seed))
                assert.deepEqual(report.samples[i], {seed, status: trace.status, ending: trace.ending, steps: trace.steps.length})
                assert.ok(trace.steps.length <= cap)
                trace.steps.slice(1).forEach((next, j) => assert.deepEqual(next.before, trace.steps[j].after))
            })
        }
    }
})

const scene = id => ({id, title: id})
const link = (id, from, to, conditions = {}) => ({id, label: id, from, to, ...conditions})
const small = (...branches) => ({start: 'a', scenes: ['a', 'b', 'c', 'd'].map(scene), branches})

test('The graph distinguishes closed cycles, dead ends, disabled edges and disconnected choices', () => {
    const fixture = small(link('forward', 'a', 'b'), link('back', 'b', 'a'),
        link('exit', 'b', 'c', {enabled: false}), link('orphan', 'd', 'c'))
    const {report} = inspectStory(fixture, [3, 7])
    assert.deepEqual(report.cycles, ['forward', 'back'])
    assert.equal(report.states.length, 2)
    assert.equal(report.stats.limited, 2)
    assert.equal(report.example.steps.length, 10)
    assert.equal(report.deadEnds.length, 0)
    assert.deepEqual(report.disabled, ['exit'])
    assert.deepEqual(report.unreachable, ['orphan'])
    assert.deepEqual(report.coverage, {hit: 2, total: 2})
    const blocked = inspectStory(small(link('go', 'a', 'b'), link('stuck', 'b', 'c', {when: 'Ticket'})), [3])
    assert.deepEqual(blocked.report.cycles, [])
    assert.deepEqual(blocked.report.deadEnds.map(s => s.scene), ['b'])
    assert.equal(blocked.report.example.status, 'dead-end')
    assert.equal(blocked.report.stats.deadEnds, 1)
    assert.deepEqual(blocked.report.unreachable, ['stuck'])
    assert.deepEqual(blocked.report.coverage, {hit: 1, total: 1})
    const empty = inspectStory(small(), [0]).report
    assert.deepEqual(empty.coverage, {hit: 0, total: 0})
    assert.deepEqual(empty.example.steps, [])
    assert.equal(empty.example.status, 'dead-end')
})

test('Search sees different inventories at the same scene and prefers the shortest failing branch', () => {
    const denied = {needs: 'Ticket', problem: 'Ticket required', add: 'Badge'}
    const graph = small(
        link('detour', 'a', 'b'), link('pick', 'a', 'c', {add: 'Ticket'}),
        link('skip', 'a', 'c'), link('continue', 'b', 'c'), link('enter', 'c', 'd', denied))
    graph.scenes[3].end = 'completed'
    const {report, paths} = inspectStory(graph, [42])
    assert.equal(pathId(report.shortestFailure), 'skip.enter')
    assert.deepEqual(report.states.filter(s => s.scene === 'c').map(s => s.items), [['Ticket'], []])
    assert.deepEqual(report.states.find(s => s.scene === 'd').items, ['Badge', 'Ticket'])
    assert.deepEqual(paths.filter(p => p.status === 'violation').map(pathId), ['skip.enter', 'detour.continue.enter'])
    assert.equal(paths.find(p => p.status === 'completed').steps.length, 2)
    assert.deepEqual(report.cycles, [])
    assert.deepEqual(report.deadEnds, [])
})

test('Malformed graph edits, duplicate seeds, excessive state counts and path explosions stop safely', () => {
    for (const graph of [
        {...small(), start: 'unknown'},
        {...small(), scenes: [scene('a'), scene('a')]},
        {...small(), scenes: [{...scene('a'), end: 'active'}]},
        small(link('missing', 'a', 'unknown')),
        small(link('x', 'a', 'b'), link('x', 'b', 'c')),
        small(link('x', 'a', 'c', {needs: 'Card'})),
        small(link('x', 'a', 'c', {enabled: 'yes'})),
        small(link('x', 'a', 'c', {add: 'Bell | Token'})),
        small(link('x', 'a', 'c', {give: 'Missing'})),
        small(link('x', 'a', 'c', {give: ['Missing']})),
        {...small(link('x', 'a', 'b')), scenes: [{...scene('a'), end: 'review'}, scene('b')]}
    ]) assert.throws(() => inspectStory(graph, [0]), TypeError)
    for (const seeds of [[], Array(1), [1, 1], [1, -2], [null], Array.from({length: 65}, (_, i) => i)]) {
        assert.throws(() => inspectStory(small(), seeds), RangeError)
    }
    const inventory = small(...Array.from({length: 8}, (_, i) => link('add' + i, 'a', 'a', {add: 'Item ' + i})))
    assert.throws(() => inspectStory(inventory, [0]), /reachable states/)
    const manyLoops = small(link('red', 'a', 'a'), link('blue', 'a', 'a'), link('green', 'a', 'a'))
    assert.throws(() => inspectStory(manyLoops, [0]), /search budget/)
})

test('Only finite named controls and tested seeds enter the simulation', () => {
    for (const bad of [
        null, 'story', [], true, Object.create(null), {scenario: 'other'}, {scenario: undefined},
        {fix: 'rewrite'}, {scenario: 'directions', fix: 'spare'}, {decision: 'west'},
        {scenario: 'directions', fix: 'pause', decision: 'north'}, {scenario: 'directions', decision: 'east'},
        {fix: 1}, {seed: -0}, {seed: -1}, {seed: 1000000}, {seed: null}, {seed: 2.5}, {seed: NaN},
        {seed: '1'}, {trials: '24'}, {trials: 65}, {trials: 0}, {trials: Infinity}, {trials: 1.1},
        {limit: 100}, {story: {}}, {options: {}}, {['__proto__']: null}, {[Symbol('seed')]: 0},
        Object.defineProperty({}, 'seed', {value: 42})
    ]) assert.throws(() => runSimulation(bad))
    let read = false
    assert.throws(() => runSimulation({get seed() { read = true }}), TypeError)
    assert.equal(read, false)
    const result = runSimulation({seed: 0, trials: 1})
    assert.throws(() => walkSeed(result, 'before', 1), /included/)
    assert.throws(() => walkSeed(result, 'else', 0), /before or after/)
    assert.throws(() => walkSeed(result, 'after', '0'), /included/)
    for (const fn of [walkSeed, simulationTrace, exportSimulation]) {
        assert.throws(() => fn({...result}), /original JSON/)
    }
})

test('Inspector events pass the shared schema and keep clue review separate from item failure', () => {
    for (const options of variants) {
        const result = runSimulation(options)
        const [run, steps] = simulationTrace(result)
        const packet = tracePacket(run, steps)
        assert.equal(packet.runId, result.runId)
        assert.equal(packet.lab, 'simulation')
        assert.match(packet.origin, /Fictional/)
        assert.equal(packet.execution, 'Local simulation')
        assert.deepEqual(packet.events.filter(e => e.durationMs != null).map(e => e.durationMs),
            [result.timing.before.median, result.timing.after.median])
        for (const event of packet.events) {
            const detail = steps.find(s => s.id === event.stepId)
            for (const key of ['name', 'inputText', 'outputText', 'description', 'assumption', 'failure']) {
                assert.ok(detail[key].length > 0)
            }
            assert.ok(event.sourceIds.length)
            assert.equal(event.tokens, null)
            assert.equal(event.costUsd, null)
        }
        const find = id => packet.events.find(e => e.stepId === id)
        assert.equal(find('select').reviewerAction, options.decision === 'pending' ? null : options.decision)
        if (options.scenario === 'stamp') {
            assert.equal(find('before').status, 'failed')
            assert.equal(find('before').reasonCode, 'missing-item')
            assert.ok(find('before').sourceIds.includes('stairs'))
            assert.equal(find('after').status, options.fix === 'original' ? 'failed' : 'complete')
            assert.equal(find('compare').status, options.fix === 'close' ? 'review' : 'complete')
        } else {
            assert.equal(find('before').status, 'complete')
            assert.equal(find('clues').reasonCode, options.fix === 'rewrite' ? 'unique-match' : 'clue-tie')
            assert.equal(find('clues').status,
                options.fix !== 'rewrite' && options.decision === 'pending' ? 'review' : 'complete')
            assert.equal(find('after').status, result.after.stats.review ? 'review' : 'complete')
        }
    }
})

test('Measured distributions report local medians and ranges, including timer ties', () => {
    const {timing} = runSimulation({trials: 64})
    assert.equal(timing.warmup, 1)
    assert.equal(timing.runs, 5)
    for (const {values, min, median, max} of [timing.before, timing.after]) {
        assert.equal(values.length, timing.runs)
        assert.ok(values.every(ms => Number.isFinite(ms) && ms >= 0))
        const sorted = [...values].sort((a, b) => a - b)
        assert.equal(min, sorted[0])
        assert.equal(median, sorted[2])
        assert.equal(max, sorted[4])
    }
})

test('A controlled test clock confirms warmup exclusion, alternating order and zero-duration ties', t => {
    // Deliberately different warmup values make an off-by-one visible.
    const intervals = [100, 200, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
    let clock = 0
    let call = 0
    t.mock.method(performance, 'now', () => {
        if (call % 2) clock += intervals[Math.floor(call / 2)] ?? 0
        call++
        return clock
    })
    const {timing} = runSimulation()
    assert.equal(call, 24)
    assert.deepEqual(timing.before, {values: [1, 2, 5, 6, 9], min: 1, median: 5, max: 9})
    assert.deepEqual(timing.after, {values: [0, 3, 4, 7, 8], min: 0, median: 4, max: 8})
    const coarse = runSimulation()
    assert.equal(call, 48)
    assert.equal(coarse.timing.before.median, 0)
    assert.equal(coarse.timing.after.median, 0)
    const timed = tracePacket(...simulationTrace(coarse)).events.filter(e => e.durationMs != null)
    assert.deepEqual(timed.map(e => e.durationMs), [0, 0])
})

test('Versioned artifacts replay independently in a fresh module without elapsed time', async () => {
    const fresh = await import('../js/simulation-engine.js?fresh-replay')
    const ids = new Set()
    for (const options of variants) {
        const result = runSimulation({...options, seed: 999999, trials: 64})
        const text = exportSimulation(result)
        ids.add(result.runId)
        const record = JSON.parse(text)
        assert.equal(record.schema, 'festival-simulation/1')
        assert.equal(record.version, 1)
        assert.equal(record.runId, result.runId)
        assert.equal(Object.hasOwn(record, 'timing'), false)
        assert.ok(Buffer.byteLength(text) <= artifactLimit)
        const replay = fresh.importSimulation('\n' + text + '\n')
        assert.equal(fresh.exportSimulation(replay), text)
        assert.deepEqual(fresh.walkSeed(replay, 'after', 999999), walkSeed(result, 'after', 999999))
        assert.throws(() => walkSeed(replay, 'after', 999999), TypeError)
    }
    assert.equal(ids.size, variants.length)
})

test('The replay rejects malformed, oversize, duplicate, outdated, changed or extended records', () => {
    const result = runSimulation({fix: 'spare'})
    const text = exportSimulation(result)
    for (const bad of [null, {}, 'invalid', '', '{}', 'null', '[[]]', '['.repeat(12000) + ']'.repeat(12000),
        text.replace('"version":1', '"version":2,"version":1'),
        text.replace('"seed":42', '"seed":20,"seed":42')]) assert.throws(() => importSimulation(bad), TypeError)
    for (const bad of ['x'.repeat(artifactLimit + 1), 'é'.repeat(artifactLimit / 2 + 1)]) {
        assert.throws(() => importSimulation(bad), /festival JSON export/)
    }
    for (const alter of [
        r => { r.version++ }, r => { r.schema = 'other/1' }, r => { r.runId = 'old' },
        r => { r.options.seed++ }, r => { r.options.fix = 'close' }, r => { delete r.options.decision },
        r => { r.options.instructions = 'take an extra step' }, r => { r.options.trials = 100000 },
        r => { r.seeds[0]++ }, r => { r.cap++ }, r => { r.story.intro = 'Rewritten' },
        r => { r.before.shortestFailure = null }, r => { r.after.stats.completed++ },
        r => { r.after.states[0].items.push('New item') }, r => { r.after.example.steps.reverse() },
        r => { r.after.paths.untested[0].id = 'changed' }, r => { r.comparison.lostPaths++ },
        r => { r.advice = {} }, r => { r.timing = {} }, r => { r.extra = [] }
    ]) {
        const changed = JSON.parse(text)
        alter(changed)
        assert.throws(() => importSimulation(JSON.stringify(changed)))
    }
    assert.equal(exportSimulation(result), text)
})

test('Rapid reruns, immutable traces and default reset isolate story and reviewer state', () => {
    const original = runSimulation()
    const text = exportSimulation(original)
    const changed = runSimulation({scenario: 'directions', fix: 'pause', decision: 'west'})
    const trace = walkSeed(changed, 'after', 42)
    assert.throws(() => { trace.steps[1].reviewer = 'east' }, TypeError)
    assert.throws(() => { original.before.states[0].items.push('item') }, TypeError)
    assert.throws(() => { changed.options.seed++ }, TypeError)
    assert.throws(() => { scenarios[0].fixes.pop() }, TypeError)
    for (const variant of [...variants, ...variants].reverse()) runSimulation(variant)
    assert.equal(exportSimulation(runSimulation()), text)
    assert.equal(exportSimulation(original), text)
    assert.equal(walkSeed(changed, 'after', 42).ending, 'West booth')
    assert.equal(walkSeed(original, 'after', 42).status, 'violation')
    assert.equal(original.advice, null)
})
