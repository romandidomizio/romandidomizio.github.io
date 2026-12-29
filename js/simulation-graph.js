import {seedGenerator} from './lab-ui.js'

export const cap = 10

// The storyboards are local code. The extra limits protect against a future
// edit that accidentally turns a short exercise into an unbounded search.
function indexStory({scenes, branches, start}) {
    if (!Array.isArray(scenes) || !Array.isArray(branches) || scenes.length > 32 || branches.length > 64) {
        throw new RangeError('Use a short storyboard with at most 32 scenes and 64 choices.')
    }
    const sceneIndex = new Map()
    const outgoing = new Map()
    const ids = new Set()
    const valid = id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id)
    const text = value => typeof value === 'string' && value.length > 0 && value.length <= 180
    const item = value => value == null || (text(value) && !value.includes('|'))
    for (const scene of scenes) {
        if (!valid(scene.id) || sceneIndex.has(scene.id) || !text(scene.title) ||
            (scene.end != null && !['completed', 'review'].includes(scene.end))) {
            throw new TypeError('Check scene IDs, titles and ending types.')
        }
        sceneIndex.set(scene.id, scene)
        outgoing.set(scene.id, [])
    }
    if (!sceneIndex.has(start)) throw new TypeError('Choose an existing starting scene.')
    for (const branch of branches) {
        if (!valid(branch.id) || ids.has(branch.id) || !text(branch.label) ||
            !sceneIndex.has(branch.from) || !sceneIndex.has(branch.to) || sceneIndex.get(branch.from).end ||
            (branch.enabled != null && typeof branch.enabled !== 'boolean') ||
            ![branch.add, branch.when, branch.unless, branch.needs].every(item) ||
            (branch.give != null && (!Array.isArray(branch.give) || branch.give.some(x => !x || !item(x)))) ||
            (branch.needs && !text(branch.problem)) || (branch.reviewer != null && !text(branch.reviewer))) {
            throw new TypeError('Check choice IDs, endpoints and conditions.')
        }
        ids.add(branch.id)
        if (branch.enabled !== false) outgoing.get(branch.from).push(branch)
    }
    return {sceneIndex, outgoing}
}

function makeState(scene, items) {
    const key = [scene.id, ...items].join(' | ')
    return {key, scene: scene.id, title: scene.title, items, status: scene.end ?? 'active'}
}

// Guards decide whether an action is offered. A missing prerequisite on an
// offered action is a counterexample. Reject it before it can grant an item.
function transition(before, branch, destination) {
    const {id, label} = branch
    const missing = branch.needs && !before.items.includes(branch.needs)
    if (missing) {
        return {id, label, before, after: {...before, status: 'violation'}, problem: branch.problem, reviewer: null}
    }
    const held = new Set(before.items)
    for (const item of branch.give ?? []) {
        if (!held.delete(item)) throw new TypeError('A handoff must account for each item exactly once.')
    }
    if (branch.add) held.add(branch.add)
    const items = [...held].sort()
    return {id, label, before, after: makeState(destination, items), problem: null, reviewer: branch.reviewer ?? null}
}

function stopped(seed, state, steps, choices) {
    if (state.status === 'violation') {
        return {seed, status: 'violation', ending: state.title, reason: steps.at(-1).problem, steps}
    }
    if (state.status === 'review') {
        return {seed, status: 'review', ending: state.title, reason: 'A person must specify the intended door before handoff.', steps}
    }
    if (state.status === 'completed') {
        return {seed, status: 'completed', ending: state.title, reason: 'The visitor finished with every required item available when needed.', steps}
    }
    if (!choices.length) {
        return {seed, status: 'dead-end', ending: state.title, reason: 'No choice is available and the story has no ending here.', steps}
    }
    if (steps.length === cap) {
        return {seed, status: 'limit', ending: state.title, reason: 'The walk used all ' + cap + ' actions with choices still available.', steps}
    }
    return null
}

// A choice participates in a cycle if its destination can lead back to its
// exact starting state. Visiting the same room with a new item can be useful.
function cyclicBranches(actions) {
    const ids = new Set()
    for (const [start, choices] of actions) {
        for (const choice of choices) {
            if (choice.problem || ids.has(choice.id)) continue
            const queue = [choice.after.key]
            const seen = new Set(queue)
            for (const key of queue) {
                if (key === start) {
                    ids.add(choice.id)
                    break
                }
                for (const step of actions.get(key)) {
                    if (step.problem || seen.has(step.after.key)) continue
                    seen.add(step.after.key)
                    queue.push(step.after.key)
                }
            }
        }
    }
    return ids
}

// All actions cost one step. The first failed action found in breadth-first
// order therefore gives a shortest trace, regardless of the sampled seeds.
function explore(story) {
    const {sceneIndex, outgoing} = indexStory(story)
    const initial = makeState(sceneIndex.get(story.start), [])
    const queue = [{state: initial, steps: []}]
    const seen = new Set([initial.key])
    const offered = new Set()
    const actions = new Map()
    let shortestFailure = null
    for (const {state, steps} of queue) {
        const choices = []
        actions.set(state.key, choices)
        for (const branch of outgoing.get(state.scene)) {
            if ((branch.when && !state.items.includes(branch.when)) ||
                (branch.unless && state.items.includes(branch.unless))) continue
            const step = transition(state, branch, sceneIndex.get(branch.to))
            choices.push(step)
            offered.add(step.id)
            if (step.problem) {
                shortestFailure ??= stopped(null, step.after, [...steps, step], [])
            } else if (!seen.has(step.after.key)) {
                seen.add(step.after.key)
                if (seen.size > 128) throw new RangeError('The storyboard exceeds 128 reachable states.')
                queue.push({state: step.after, steps: [...steps, step]})
            }
        }
    }
    const branches = story.branches.map(branch => ({
        id: branch.id, label: branch.label,
        from: sceneIndex.get(branch.from).title, to: sceneIndex.get(branch.to).title,
        reachable: offered.has(branch.id), enabled: branch.enabled !== false, attempts: 0
    }))
    const states = queue.map(item => item.state)
    const cyclic = cyclicBranches(actions)
    const cycles = branches.filter(b => cyclic.has(b.id)).map(b => b.label)
    const deadEnds = states.filter(s => s.status === 'active' && !actions.get(s.key).length)
    const unreachable = branches.filter(b => b.enabled && !b.reachable).map(b => b.label)
    const disabled = branches.filter(b => !b.enabled).map(b => b.label)
    const endings = [...new Set(states.filter(s => s.status === 'completed').map(s => s.title))]
    const report = {states, branches, cycles, deadEnds, unreachable, disabled, endings, shortestFailure}
    return {initial, actions, report}
}

export function pathId(trace) {
    return trace.steps.map(step => step.id).join('.')
}

// Count distinct action sequences separately from graph states. A repeated
// wait consumes an action and creates another bounded route through the story.
function boundedPaths(initial, actions) {
    const paths = []
    let visited = 0
    function visit(state, steps) {
        if (++visited > 4096) throw new RangeError('The storyboard exceeds the search budget.')
        const choices = actions.get(state.key)
        const end = stopped(null, state, steps, choices)
        if (end) paths.push(end)
        else for (const step of choices) visit(step.after, [...steps, step])
    }
    visit(initial, [])
    return paths.sort((a, b) => a.steps.length - b.steps.length)
}

function walk(initial, actions, seed) {
    const draw = seedGenerator(seed)
    const steps = []
    let state = initial
    while (true) {
        const choices = actions.get(state.key)
        const end = stopped(seed, state, steps, choices)
        if (end) return end
        // A forced step consumes no random draw. New prompts with a single
        // legal answer leave the next shared choice on the same draw.
        const step = choices.length === 1 ? choices[0] : choices[Math.floor(draw() * choices.length)]
        steps.push(step)
        state = step.after
    }
}

export function inspectStory(story, seeds) {
    if (!Array.isArray(seeds) || seeds.length < 1 || seeds.length > 64 || new Set(seeds).size !== seeds.length) {
        throw new RangeError('Supply 1 to 64 different seeds.')
    }
    const {initial, actions, report} = explore(story)
    const paths = boundedPaths(initial, actions)
    const sampled = Array.from(seeds, seed => walk(initial, actions, seed))
    const attempted = new Set(sampled.map(pathId))
    const byId = new Map(report.branches.map(branch => [branch.id, branch]))
    const stats = {completed: 0, violations: 0, review: 0, limited: 0, deadEnds: 0}
    const bucket = {completed: 'completed', violation: 'violations', review: 'review', limit: 'limited', 'dead-end': 'deadEnds'}
    for (const trace of sampled) {
        stats[bucket[trace.status]]++
        for (const step of trace.steps) byId.get(step.id).attempts++
    }
    const untested = paths.filter(path => !attempted.has(pathId(path))).map(path => ({
        id: pathId(path), labels: path.steps.map(step => step.label), status: path.status, ending: path.ending
    }))
    report.stats = stats
    report.coverage = {
        hit: report.branches.filter(b => b.attempts > 0).length,
        total: report.branches.filter(b => b.reachable).length
    }
    report.paths = {hit: attempted.size, total: paths.length, untested}
    report.example = report.shortestFailure ?? paths.find(p => p.status === 'review') ??
        paths.find(p => p.status === 'completed') ?? paths[0]
    report.samples = sampled.map(({seed, status, ending, steps}) => ({seed, status, ending, steps: steps.length}))
    return {report, paths, sampled}
}
