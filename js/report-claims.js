// The archive has a closed claim vocabulary. Models can select a wording
// and position, but all facts, counts and citations come from local records.
import { same } from './verification-format.js'

const statusText = {
    pass: 'passed', fail: 'failed', 'not-applicable': 'does not apply',
    missing: 'has missing evidence', pending: 'is pending verification',
    stale: 'has stale evidence', conflict: 'has conflicting evidence', review: 'needs review'
}

function basis(finding, record, scan) {
    switch (finding.reasonCode) {
        case 'policy-match':
        case 'policy-mismatch':
            return record.values[0] === 'absent' ?
                'the export shows that the required policy is unset' :
                `the export lists ${record.name} as ${record.values[0]}`
        case 'record-missing': return 'the record was removed'
        case 'verification-pending': return 'the supplied copy is marked provisional'
        case 'expired-record': return `the observation is ${record.ageDays} days old`
        case 'inconsistent-records': return 'the supplied observations disagree'
        case 'no-export-feature': return 'the signed inventory excludes file downloads'
        case 'curator-gate': return 'the inventory requires curator review before download'
        case 'missing-curator-gate': return 'the inventory permits downloads without review'
        case 'inspect-static-findings':
        case 'pattern-confirmed':
            return `the supplied scan flags ${scan.uniqueCount} distinct logging calls for restricted fields`
        case 'pattern-absent': return 'the repaired fixture has no matching direct logging calls'
        case 'reviewer-request': return 'a reviewer requested another observation'
        default: throw new Error('Unknown finding. Refresh the assessment before drafting.')
    }
}

function selectedNumbers(f, record, scan) {
    if (f.reasonCode === 'expired-record') return [record.ageDays]
    if (['inspect-static-findings', 'pattern-confirmed'].includes(f.reasonCode)) return [scan.uniqueCount]
    if (['policy-match', 'policy-mismatch'].includes(f.reasonCode)) {
        return record.values.filter(Number.isInteger)
    }
    return []
}

function findingCard(a, f) {
    const record = a.records.find(r => r.id === f.refs[0])
    const why = basis(f, record, a.scan)
    const subject = 'the ' + f.title.toLowerCase() + ' check ' + statusText[f.status]
    const decision = f.action === 'confirm' ? ', and the reviewer confirmed this finding' :
        f.action === 'request' && f.reasonCode !== 'reviewer-request' ? ', and a reviewer requested evidence' : ''
    const sentence = words => words[0].toUpperCase() + words.slice(1) + decision + '.'
    return {
        id: f.id, title: f.title, refs: [...f.refs], status: f.status,
        numbers: selectedNumbers(f, record, a.scan),
        text: sentence(subject + ' because ' + why),
        alternate: sentence(why + ', so ' + subject)
    }
}

function summaryCard(a) {
    const {total, pass, fail, notApplicable, unresolved, confirmed} = a.counts
    const outcomes = `${pass} passed, ${fail} failed, ${notApplicable} did not apply and ` +
        `${unresolved} ${unresolved === 1 ? 'remains' : 'remain'} unresolved`
    return {
        id: 'summary', title: 'Review totals', refs: a.records.map(r => r.id),
        status: unresolved ? 'review' : fail ? 'fail' : 'pass',
        numbers: [total, pass, fail, notApplicable, unresolved, confirmed],
        text: `Of ${total} checks, ${outcomes}, with ${confirmed} reviewer confirmation${confirmed === 1 ? '' : 's'}.`,
        alternate: `The reviewer confirmed ${confirmed} of ${total} findings, and across all checks ${outcomes}.`
    }
}

export function plan(a) {
    return [summaryCard(a), ...a.findings.map(f => findingCard(a, f))]
}

function claim(card, alternate = false) {
    return {
        id: (alternate ? 'alt-' : 'line-') + card.id,
        text: alternate ? card.alternate : card.text,
        refs: [...card.refs]
    }
}

export function choices(card) {
    const {id, text} = claim(card, true)
    return {...claim(card), variant: {id, text}}
}

export function section(card, alternate = false) {
    return {id: card.id, title: card.title, status: card.status, approved: false, claim: claim(card, alternate)}
}

export function selectDraft(cards, ids) {
    if (!Array.isArray(ids) || ids.length !== cards.length) {
        throw new Error('A draft must cover every finding and the summary exactly once.')
    }
    const remaining = new Map(cards.map(card => [card.id, card]))
    const sections = []
    for (const id of ids) {
        const card = cards.find(c => id === 'line-' + c.id || id === 'alt-' + c.id)
        if (!card || !remaining.delete(card.id)) {
            throw new Error('The draft repeated or invented a statement. Keep the local wording.')
        }
        sections.push(section(card, id === 'alt-' + card.id))
    }
    return {
        summary: sections.find(s => s.id === 'summary'),
        sections: sections.filter(s => s.id !== 'summary')
    }
}

const ordered = values => [...values].sort((a, b) => a - b)

export function verifyClaims(a, summary, sections) {
    const cards = plan(a)
    const remaining = new Map(cards.map(card => [card.id, card]))
    let citations = 0
    for (const item of [summary, ...sections]) {
        const card = remaining.get(item.id)
        if (!card || card.status !== item.status || item.title !== card.title ||
            !same(item.claim.refs, card.refs) || !card.refs.every(id => a.records.some(r => r.id === id))) {
            throw new Error('A finding or citation changed. Rebuild the report from its records.')
        }
        // Match exactly one permitted wording, then check each numeric
        // token as a multiset, including duplicate counts and zeros.
        const numbers = (item.claim.text.match(/[0-9]+/g) ?? []).map(Number)
        if ((!same(item.claim, claim(card)) && !same(item.claim, claim(card, true))) ||
            !same(ordered(numbers), ordered(card.numbers))) {
            throw new Error('A statement differs from its evidence. Use the current verified draft.')
        }
        remaining.delete(item.id)
        citations += card.refs.length
    }
    if (remaining.size) throw new Error('The report is missing a finding. Rebuild it before review.')
    return {claims: cards.length, citations, verified: true}
}
