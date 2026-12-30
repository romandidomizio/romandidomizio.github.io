// Both agents receive standardized feature vectors. Nothing in this module
// receives the test annotations. The browser scores outcomes separately.
const FEATURES = 23;
const REVIEW_CUTOFF = 0.5;

function checkModel(data) {
    const vector = values => Array.isArray(values) && values.length === FEATURES &&
        values.every(Number.isFinite);
    const validTree = (node, depth = 0) => {
        if (node === 0 || node === 1) return true;
        return depth < 20 && Array.isArray(node) && node.length === 4 &&
            Number.isInteger(node[0]) && node[0] >= 0 && node[0] < FEATURES &&
            Number.isFinite(node[1]) && validTree(node[2], depth + 1) && validTree(node[3], depth + 1);
    };
    const startIndex = i => Number.isInteger(i) && i >= 0 && i <= 6050 && i % 5 === 0;
    if (data.window !== 50 || data.bin !== 5 || data.defaultVotes !== 31 ||
        data.trees.length !== 200 || !data.trees.every(tree => validTree(tree)) ||
        !vector(data.reviewer.weights) || !Number.isFinite(data.reviewer.bias) ||
        data.means.length !== 1220 || !data.means.every(Number.isFinite) ||
        data.windows.length !== 243 || data.reference.length !== 726 ||
        !data.windows.every(([i, x], n) => startIndex(i) && vector(x) && (!n || data.windows[n - 1][0] < i)) ||
        !data.reference.every(([i, label, x]) => startIndex(i) && [0, 1].includes(label) && vector(x)) ||
        new Set([...data.windows, ...data.reference].map(row => row[0])).size !== 969) {
        throw new Error('Invalid Curiosity model data');
    }
}

function forestVotes(trees, features) {
    // scikit-learn casts inputs to float32 before traversing the trees.
    const x = Float32Array.from(features);
    let votes = 0;
    for (let node of trees) {
        // Each validated branch is [feature, split, left, right]. Avoid
        // unpacking an array at every node of all 48,600 traversals.
        while (Array.isArray(node)) node = x[node[0]] <= node[1] ? node[2] : node[3];
        votes += node;
    }
    return votes;
}

function logisticScore(model, features) {
    const logOdds = model.weights.reduce((sum, weight, i) => sum + weight * features[i], model.bias);
    return 1 / (1 + Math.exp(-logOdds));
}

// Retrieve context only for contested decisions. Do not count near-duplicates
// as independent neighbors or use an overlapping copy of the query.
function findExamples(reference, start, features, length) {
    const candidates = [];
    for (const [index, label, x] of reference) {
        if (Math.abs(index - start) < length) continue;
        let squaredDistance = 0;
        for (let i = 0; i < FEATURES; i++) squaredDistance += (x[i] - features[i]) ** 2;
        candidates.push({ start: index, label, distance: Math.sqrt(squaredDistance) });
    }
    // Select only the next eligible neighbor. The exclusion region changes
    // after each pick. Equal distances still favor the earlier window.
    const compare = (a, b) => a.distance - b.distance || a.start - b.start;
    const matches = [];
    while (matches.length < 3) {
        let best;
        for (const item of candidates) {
            if (best && compare(item, best) >= 0) continue;
            if (matches.every(other => Math.abs(item.start - other.start) >= length)) best = item;
        }
        if (!best) break;
        matches.push(best);
    }
    return matches;
}

function detectionAgent(votes, threshold) {
    return { votes, decision: votes >= threshold ? 'alert' : 'clear' };
}

function reviewAgent(score, proposal, retrieve) {
    const decision = score >= REVIEW_CUTOFF ? 'alert' : 'clear';
    if (proposal.decision === decision) return { score, decision, action: 'accept' };
    return { score, decision, action: 'escalate', examples: retrieve() };
}

export function createWorkflow(data) {
    checkModel(data);
    // Inference is independent of user settings. Moving the cutoff reruns
    // routing without re-evaluating 48,600 trees on every touch event.
    const signals = data.windows.map(([start, x]) => ({
        start,
        votes: forestVotes(data.trees, x),
        score: logisticScore(data.reviewer, x),
        search: () => findExamples(data.reference, start, x, data.window)
    }));
    const examples = new Map();

    return function run(threshold) {
        if (!Number.isInteger(threshold) || threshold < 1 || threshold > data.trees.length) {
            throw new RangeError('Threshold must be a valid number of votes');
        }
        return signals.map(({ start, votes, score, search }) => {
            const detector = detectionAgent(votes, threshold);
            const reviewer = reviewAgent(score, detector, () => {
                if (!examples.has(start)) examples.set(start, search());
                return examples.get(start);
            });
            const route = reviewer.action === 'escalate' ? 'review' : detector.decision;
            return { start, detector, reviewer, route };
        });
    };
}
