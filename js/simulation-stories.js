// Two original stories set at a harbor festival. Only these named scenes and
// controls can enter a replay. Each item and choice is visible in the trace.
export const scenarios = [
    {
        id: 'stamp', title: 'Lanterns at low tide',
        intro: 'At the harbor festival, pick up a card, stamp it with the lighthouse seal and mail it. Visitors who ring the bell can collect a blue ribbon.',
        question: 'Close the shortcut or offer a spare card?',
        invariant: 'A visitor must hold a stamp card before using the seal press.',
        fixes: [
            {id: 'original', label: 'Original story', detail: 'The waterfront steps go straight to the press.'},
            {id: 'close', label: 'Close the shortcut', detail: 'Send every visitor through the card desk.'},
            {id: 'spare', label: 'Offer a spare', detail: 'At the press, offer an extra card to anyone arriving without one.'}
        ]
    },
    {
        id: 'directions', title: 'Two striped doors',
        intro: 'A visitor picks up a folded festival map. Across the landing, two striped doors flank the steps. A compass marks the east studio and an anchor marks the west booth.',
        question: 'Would you let a simulated visitor choose the recipient?',
        invariant: 'A visitor must carry the folded map before handing it over.',
        fixes: [
            {id: 'original', label: 'Original instruction', detail: 'A simulated visitor chooses among the best literal matches.'},
            {id: 'pause', label: 'Ask the author', detail: 'Pause before handoff until a person specifies the destination.'},
            {id: 'rewrite', label: 'Name a landmark', detail: 'Add the compass to the instruction and test both doors again.'}
        ]
    }
]

function festival(fix) {
    const card = 'Stamp card'
    const bell = 'Bell token'
    const seal = 'Lighthouse seal'
    return {
        start: 'gate',
        scenes: [
            {id: 'gate', title: 'Harbor gate'},
            {id: 'desk', title: 'Card desk'},
            {id: 'landing', title: 'Bell landing'},
            {id: 'bell', title: 'Festival bell'},
            {id: 'press', title: 'Seal press'},
            {id: 'post', title: 'Postbox'},
            {id: 'sent', title: 'Card mailed', end: 'completed'},
            {id: 'ribbon', title: 'Blue ribbon', end: 'completed'}
        ],
        branches: [
            {id: 'shortcut', label: 'Take the waterfront shortcut', from: 'gate', to: 'landing', enabled: fix !== 'close'},
            {id: 'card', label: 'Pick up a card at the desk', from: 'gate', to: 'desk', add: card},
            {id: 'stairs', label: 'Climb the steps to the press', from: 'landing', to: 'press'},
            {id: 'ring', label: 'Ring the bell for a token', from: 'landing', to: 'bell', add: bell},
            {id: 'wait', label: 'Watch another ferry', from: 'landing', to: 'landing'},
            {id: 'return', label: 'Bring the token to the card desk', from: 'bell', to: 'desk', add: card},
            {id: 'walk', label: 'Walk to the press', from: 'desk', to: 'press'},
            {id: 'spare', label: 'Pick up a spare card', from: 'press', to: 'press',
                enabled: fix === 'spare', unless: card, add: card},
            {id: 'stamp', label: 'Stamp the lighthouse seal', from: 'press', to: 'post',
                when: fix === 'spare' ? card : null, needs: card, add: seal,
                problem: 'The visitor reached the press without a stamp card. The seal cannot be applied.'},
            {id: 'mail', label: 'Mail the stamped card', from: 'post', to: 'sent', unless: bell, give: [card, seal]},
            {id: 'prize', label: 'Mail the card and trade the token for a ribbon', from: 'post', to: 'ribbon',
                when: bell, give: [card, seal, bell], add: 'Blue ribbon'}
        ]
    }
}

function directions(fix, decision) {
    const map = 'Folded map'
    const instruction = fix === 'rewrite' ?
        'Take the map to the striped door marked with a compass by the steps.' :
        'Take the map to the striped door by the steps.'
    const signs = [
        {id: 'east', title: 'East studio', clues: ['striped', 'steps', 'compass']},
        {id: 'west', title: 'West booth', clues: ['striped', 'steps', 'anchor']}
    ]
    // A literal word match illustrates a possible editorial issue. No
    // participant data, model inference or assumed human intent is involved.
    const words = instruction.toLowerCase().match(/[a-z]+/g)
    const vocabulary = new Set(signs.flatMap(s => s.clues))
    const clues = [...new Set(words.filter(word => vocabulary.has(word)))]
    const doors = signs.map(sign => ({
        id: sign.id, title: sign.title, matches: clues.filter(word => sign.clues.includes(word)),
        total: clues.length
    }))
    const best = Math.max(...doors.map(d => d.matches.length))
    const ambiguous = doors.filter(d => d.matches.length === best).length > 1
    const ask = fix === 'pause' && ambiguous
    const advice = {
        instruction, doors, ambiguous,
        question: 'Which recipient did the author intend?',
        note: ambiguous ?
            'Both signs match every named clue. A person should clarify the intended handoff before the visitor chooses a door.' :
            'Only the east sign matches the compass clue. Ask a reader to test whether the new wording helps.'
    }
    return {
        start: 'table', advice,
        scenes: [
            {id: 'table', title: 'Map table'},
            {id: 'steps', title: 'Two striped doors'},
            ...doors.map(d => ({id: d.id, title: d.title, end: 'completed'})),
            {id: 'author', title: 'Waiting for the author', end: 'review'}
        ],
        branches: [
            {id: 'collect', label: 'Pick up the folded map', from: 'table', to: 'steps', add: map},
            {id: 'ask', label: 'Pause and ask which door', from: 'steps', to: 'author',
                enabled: ask && decision === 'pending'},
            ...doors.map(d => ({
                id: d.id, label: 'Hand the map to the ' + d.title.toLowerCase(),
                from: 'steps', to: d.id, needs: map, give: [map], problem: 'The visitor has no folded map to deliver.',
                enabled: ask ? decision === d.id : d.matches.length === best,
                reviewer: ask ? 'Author chose the ' + d.title.toLowerCase() : null
            }))
        ]
    }
}

export function storyboard({scenario, fix, decision}) {
    if (scenario === 'stamp') return festival(fix)
    if (scenario === 'directions') return directions(fix, decision)
    throw new TypeError('Choose one of the two festival stories.')
}
