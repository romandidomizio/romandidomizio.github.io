// The inspector and JSON download use the same two locally authored stories.
// Only five validated controls can change a run.
import {artifactLimit, decode, encode, exactKeys, freeze, same} from './verification-format.js'
import {cap, inspectStory, pathId} from './simulation-graph.js'
import {scenarios as choices, storyboard} from './simulation-stories.js'

export {artifactLimit}
export const scenarios = freeze(choices)
const schema = 'festival-simulation/1'
const version = 1
const defaults = {scenario: 'stamp', fix: 'original', decision: 'pending', seed: 42, trials: 24}
const recordings = new WeakMap()

function controls(input) {
    if (!input || Object.getPrototypeOf(input) !== Object.prototype ||
        Reflect.ownKeys(input).some(key => !Object.hasOwn(defaults, key) ||
            !Object.getOwnPropertyDescriptor(input, key).enumerable ||
            !Object.hasOwn(Object.getOwnPropertyDescriptor(input, key), 'value'))) {
        throw new TypeError('Choose only a story, fix, reviewer decision, seed and trial count.')
    }
    const options = {...defaults, ...input}
    const {scenario, fix, decision, seed, trials} = options
    const story = scenarios.find(s => s.id === scenario)
    if (!story?.fixes.some(f => f.id === fix)) throw new TypeError('Choose a fix listed for this story.')
    if (decision !== 'pending' && !(fix === 'pause' && ['east', 'west'].includes(decision))) {
        throw new TypeError('Ask the author before selecting a destination.')
    }
    if (!Number.isSafeInteger(seed) || seed < 0 || seed > 999999 || Object.is(seed, -0)) {
        throw new RangeError('Use a whole seed from 0 through 999999.')
    }
    if (!Number.isSafeInteger(trials) || trials < 1 || trials > 64) {
        throw new RangeError('Use 1 through 64 trials.')
    }
    return {options, story}
}

function compare(before, after) {
    const complete = trace => trace.status === 'completed'
    const kept = new Set(after.paths.filter(complete).map(pathId))
    const lost = before.paths.filter(p => complete(p) && !kept.has(pathId(p)))
    const lostEndings = before.report.endings.filter(name => !after.report.endings.includes(name))
    const repairedSeeds = []
    const regressedSeeds = []
    const changedEndings = []
    before.sampled.forEach((original, i) => {
        const selected = after.sampled[i]
        if (original.status === 'violation' && complete(selected)) repairedSeeds.push(original.seed)
        if (complete(original) && !complete(selected)) regressedSeeds.push(original.seed)
        if (complete(original) && complete(selected) && original.ending !== selected.ending) {
            changedEndings.push(original.seed)
        }
    })
    return {
        fixed: Boolean(before.report.shortestFailure && !after.report.shortestFailure),
        lostPaths: lost.length, lostEndings, shortestLost: lost[0] ?? null,
        repairedSeeds, regressedSeeds, changedEndings
    }
}

function distribution(values) {
    const sorted = [...values].sort((a, b) => a - b)
    return {values, min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1)}
}

function measure(original, selected, seeds) {
    const warmup = 1
    const runs = 5
    const values = [[], []]
    const last = []
    for (let i = 0; i < warmup + runs; i++) {
        for (const side of i % 2 ? [1, 0] : [0, 1]) {
            const story = side === 0 ? original : selected
            const start = performance.now()
            last[side] = inspectStory(story, seeds)
            const elapsed = performance.now() - start
            if (i >= warmup) values[side].push(elapsed)
        }
    }
    const timing = {warmup, runs, before: distribution(values[0]), after: distribution(values[1])}
    return {before: last[0], after: last[1], timing}
}

export function runSimulation(input = {}) {
    const {options, story} = controls(input)
    const {scenario, fix, decision, seed, trials} = options
    const runId = ['festival', version, scenario, fix, decision, seed, trials].join('.')
    // This stride is coprime to a million, so the seeds cannot repeat within
    // a batch. One draw per genuine choice, in the authored branch order.
    const seeds = Array.from({length: trials}, (_, i) => (seed + i * 104729) % 1000000)
    const original = storyboard({...options, fix: 'original', decision: 'pending'})
    const selected = storyboard(options)
    const {before, after, timing} = measure(original, selected, seeds)
    // If the failed approach still exists, show its repaired continuation.
    // The shortest unrelated success could hide the spare-card step.
    const failed = before.report.shortestFailure
    if (failed && !after.report.shortestFailure) {
        const approach = failed.steps.slice(0, -1)
        const continuation = after.paths.find(p => p.status === 'completed' &&
            approach.every((step, i) => p.steps[i]?.id === step.id))
        if (continuation) after.report.example = continuation
    }
    const result = freeze({
        schema, version, runId, origin: 'Independent portfolio demo · Fictional stories',
        execution: 'Local simulation', options, story, seeds, cap,
        before: before.report, after: after.report, comparison: compare(before, after),
        advice: selected.advice ?? null, timing
    })
    // Only the caller's live result can retrieve its own step-by-step walks.
    recordings.set(result, freeze({before: before.sampled, after: after.sampled}))
    return result
}

function lookup(result) {
    const walks = recordings.get(result)
    if (!walks) throw new TypeError('Run a festival story or open its original JSON export.')
    return walks
}

export function walkSeed(result, side, seed) {
    const walks = lookup(result)
    if (!['before', 'after'].includes(side)) throw new TypeError('Choose before or after.')
    const index = result.seeds.indexOf(seed)
    if (index < 0) throw new RangeError('Choose a seed included in this run.')
    return walks[side][index]
}

function replay(result) {
    const {timing, ...stable} = result
    return stable
}

export function exportSimulation(result) {
    lookup(result)
    return encode(replay(result))
}

export function importSimulation(text) {
    if (typeof text !== 'string') throw new TypeError('Read the festival export as JSON text.')
    let value
    try {
        value = decode(text)
    } catch (error) {
        if (error instanceof RangeError) throw new RangeError('Choose a festival JSON export of at most ' + artifactLimit / 1024 + ' KiB.')
        throw error
    }
    if (value?.schema !== schema || value.version !== version ||
        !exactKeys(value.options, Object.keys(defaults))) {
        throw new TypeError('Open a version 1 festival export with all five controls.')
    }
    // Only controls enter the computation. All imported observations and
    // prose must match the local story exactly before the replay can be used.
    const result = runSimulation(value.options)
    if (!same(value, replay(result))) throw new TypeError('The results differ from this story. Export a fresh run.')
    return result
}

function count(n, noun) {
    return n + ' ' + noun + (n === 1 ? '' : 's')
}

function tested(id, parent, report, result) {
    const selected = id === 'after'
    const {shortestFailure, stats, coverage, paths} = report
    const status = shortestFailure ? 'failed' : report.deadEnds.length ? 'blocked' :
        stats.review || stats.limited ? 'review' : 'complete'
    const reason = shortestFailure ? 'missing-item' : report.deadEnds.length ? 'dead-end' :
        stats.review ? 'awaiting-author' : stats.limited ? 'step-limit' : 'required-items-present'
    return {
        id, parent, name: selected ? 'Test the selection' : 'Test the original',
        input: selected ? result.options.fix : 'original', output: id + '.walks',
        sources: [result.story.id, id + '.states', id + '.paths', ...report.example.steps.map(s => s.id)],
        reason, status,
        ms: result.timing[id].median,
        description: 'Check each reachable inventory, list bounded routes and replay every seed. Time is the median per evaluation.',
        inputText: count(result.seeds.length, 'walk') + ' with a limit of ' + result.cap + ' actions per walk.',
        outputText: coverage.hit + ' of ' + count(coverage.total, 'choice') + ' attempted. ' +
            paths.hit + ' of ' + count(paths.total, 'route') + ' tested. ' +
            (shortestFailure ? 'A shortest failure takes ' + count(shortestFailure.steps.length, 'step') + '. ' : '') +
            report.example.reason,
        assumption: result.story.invariant,
        failure: 'Reject the action before granting any item. Keep a shortest failing trace for inspection.'
    }
}

export function simulationTrace(result) {
    lookup(result)
    const {runId, version, origin, execution, story, options, comparison, advice} = result
    const run = {id: runId, lab: 'simulation', version, origin, mode: execution}
    const fix = story.fixes.find(f => f.id === options.fix)
    const steps = [{
        id: 'prepare', name: 'Choose the story', input: story.id,
        output: 'seed-list', sources: [story.id], reason: 'shared-seeds',
        description: 'Start every walk at the first scene with an empty inventory.',
        inputText: story.title, outputText: count(options.trials, 'seed') + ' starting at ' + options.seed + '.',
        assumption: 'A simulated visitor chooses uniformly among available actions.',
        failure: 'Stop if a control is unknown or outside its range.'
    }, tested('before', 'prepare', result.before, result)]
    if (advice) {
        const needsInput = advice.ambiguous && options.decision === 'pending'
        steps.push({
            id: 'clues', name: 'Compare door signs', parent: 'before', input: 'instruction',
            output: 'matched-words', sources: advice.doors.map(d => d.id),
            status: needsInput ? 'review' : 'complete', reason: advice.ambiguous ? 'clue-tie' : 'unique-match',
            description: 'Count the named clues on each door. This editorial check cannot establish intent.',
            inputText: advice.instruction, outputText: advice.doors.map(d =>
                d.title + ' matches ' + d.matches.length + ' of ' + d.total).join('. ') + '.',
            assumption: 'Only literal matches to the words on the signs count.',
            failure: 'On a tie, ask a person to identify the recipient before delivering the map.'
        })
    }
    const selection = options.decision === 'pending' ? null : options.decision
    steps.push({
        id: 'select', parent: advice ? 'clues' : 'before', name: 'Apply the choice',
        input: 'before.walks', output: fix.id, sources: [story.id, fix.id],
        action: selection, reason: selection ? 'author-choice' : 'story-selection',
        description: fix.detail, inputText: story.question,
        outputText: selection ? 'Author chose the ' + selection + ' door.' : fix.label,
        assumption: 'Every walk starts again with the original seed.',
        failure: advice ? 'An unresolved author review stops the visitor before handoff.' :
            'Removing access to the bell also removes the ribbon ending.'
    }, tested('after', 'select', result.after, result))
    const changed = comparison.lostPaths > 0 || comparison.regressedSeeds.length > 0
    steps.push({
        id: 'compare', parent: 'after', name: 'Check for regressions',
        input: 'after.walks', output: 'route-comparison', sources: ['before.walks', 'after.walks'],
        reason: changed ? 'review-lost-routes' : 'completed-routes-preserved', status: changed ? 'review' : 'complete',
        description: 'Compare formerly complete routes and ending names. Check each paired seed separately.',
        inputText: result.before.endings.join(', '),
        outputText: count(comparison.lostPaths, 'complete route') + ' lost. ' +
            count(comparison.changedEndings.length, 'walk') + ' finished at a different ending.',
        assumption: 'Different action sequences count separately, including repeated waits.',
        failure: 'Inspect the shortest lost route and decide whether closing it was intentional.'
    })
    return [run, steps]
}
