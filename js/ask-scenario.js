import { el, download } from './lab-ui.js';
import { action, link, p } from './ask-view.js';
import { missions } from './lab-catalog.js';
import { changes, exportPlan, plan, variant } from './scenarios.js';
import { propose, acceptProposal, transfer } from './plan-request.js';

export const form = {
    heading: 'Describe one decision', label: 'Your scenario request', action: 'Preview locally',
    placeholder: 'What happens if the team has only two workers?', caption: 'Scenario preview',
    share: 'Your request will be sent to propose settings for a registered lab. A response cannot start a run.',
    starters: [
        'Build a lab scenario where one missing record changes the outcome.',
        'Try the rover alert at sample 4,635 with a cutoff of 117 votes.',
        'Compare private memory with two workers in a capacity test.'
    ]
};

export function match(text) {
    const local = propose(text);
    return { result: local.proposal, input: { text }, validate: raw => acceptProposal(raw, local) };
}

function description(preset, c) {
    if (preset === 'audit') return 'Location evidence · ' + c.evidence;
    if (preset === 'capacity') return `${c.replicas} ${c.replicas === 1 ? 'worker' : 'workers'} requested · ${c.memory} notes`;
    return `Window starting at ${c.start.toLocaleString('en-US')} · cutoff of ${c.votes} ${c.votes === 1 ? 'vote' : 'votes'}`;
}

export function render(result) {
    const { preset, controls } = result;
    const m = missions[preset];
    const before = plan(preset);
    const changed = changes(before, result);
    const alternate = variant(result);
    const feedback = p('', 'lab-note');
    feedback.setAttribute('role', 'status');
    feedback.hidden = true;
    const proceed = action('Open preview', () => {
        try { location.assign(transfer(result, sessionStorage)); }
        catch {
            feedback.textContent = 'This tab cannot store the preview. Save the scenario here, open the Operations Center and choose “Save, reopen or share a scenario” to load it.';
            feedback.hidden = false;
        }
    }, true);
    return [p(m.origin + ' · ' + m.execution, 'lab-label'), p(m.question, 'lab-lead'),
        el('ol', {}, el('li', {}, 'Your run · ' + description(preset, controls)),
            el('li', {}, 'Compare · ' + description(preset, alternate.controls))),
        p(changed.length ? 'Changes from the preset · ' + changed.join(', ') : 'These are the preset settings.'),
        p('Two steps with a review checkpoint. Each step has a ten-second limit. The mission runs locally with $0 external API cost. ' + m.limits, 'lab-muted'),
        p('Opening the preview stores only the preset and its controls in this tab for a one-time transfer within five minutes. No prompt is included. You start the run separately.', 'lab-note'),
        el('div', { class: 'lab-actions' }, proceed,
            action('Save scenario (JSON)', () => download('scenario-' + preset + '.json', exportPlan(result))),
            link('/operations.html#builder', 'Operations Center')), feedback];
}
