import type { RenderOptions } from 'mermaid-isomorphic';

const SHAPES = ':is(rect, circle, ellipse, polygon, path)';

const themeCSS = `
.node ${SHAPES}, .actor, g rect.rect, .labelBox, .activation0, .activation1, .activation2,
.stateGroup rect, .statediagram-state rect, g.classGroup rect, [id$='-sequencenumber'] circle {
  fill: var(--ui-color-surface) !important; stroke: var(--ui-color-subtle) !important;
}
.cluster rect, .statediagram-cluster rect { fill: var(--ui-color-page) !important; stroke: var(--ui-color-subtle) !important; }
.node.ext ${SHAPES} { fill: var(--ui-color-page) !important; }
.node.focus ${SHAPES} { fill: var(--ui-color-agent-working-wash) !important; stroke: var(--ui-color-agent-working) !important; stroke-width: 2px !important; }
.node.fail ${SHAPES} { fill: var(--ui-color-agent-error-wash) !important; stroke: var(--ui-color-agent-error) !important; stroke-width: 2px !important; }
.note, rect.note, .statediagram-note :is(rect, path) { fill: var(--ui-color-agent-waiting-for-input-wash) !important; stroke: var(--ui-color-agent-waiting-for-input) !important; }
.label, .nodeLabel, .nodeLabel p, .cluster-label span, .cluster-label text, .cluster text, .cluster span,
.edgeLabel, .edgeLabel p, .edgeLabel span, .classTitle, .classTitleText,
text.actor > tspan, .messageText, .labelText, .labelText > tspan, .loopText, .loopText > tspan,
.noteText, .noteText > tspan, .sectionTitle, .sectionTitle > tspan, .sequenceNumber, .stateLabel, .state-title, .nodeLabel span, .label text, .label span, .label p, .cardinality, .edgeTerminals {
  fill: var(--ui-color-text) !important; color: var(--ui-color-text) !important; stroke: none !important;
}
.edgeLabel, .edgeLabel p, .labelBkg { background-color: var(--ui-color-page) !important; }
.edgeLabel rect { fill: var(--ui-color-page) !important; opacity: 1 !important; }
.edgePath .path, .flowchart-link, .relation, .transition, .actor-line, .messageLine0, .messageLine1, .loopLine, .divider, .note-edge {
  stroke: var(--ui-color-muted) !important;
}
.marker, .marker.cross, .arrowheadPath, [id$='-arrowhead'] path, [id$='-crosshead'] path, .start-state, .state-start, .node circle.state-start, .state-end, .fork-join, [id*='barbEnd'], [id*='-extension'], [id*='-composition'], [id*='-dependency'] {
  fill: var(--ui-color-muted) !important; stroke: var(--ui-color-muted) !important;
}
`;

export const DIAGRAM_CONFIG = {
  theme: 'base',
  themeCSS,
} satisfies RenderOptions['mermaidConfig'];
