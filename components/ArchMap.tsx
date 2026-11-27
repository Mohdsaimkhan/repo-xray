'use client';
import dagre from '@dagrejs/dagre';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  type Edge as FlowEdge,
  type Node as FlowNode,
  type NodeProps,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useEffect, useMemo, useState } from 'react';
import type { Analysis, Module } from '@/lib/types';
import { FileLink, KIND_COLORS } from './shared';

const W = 230;
const H = 78;

type Dir = 'LR' | 'TB';
type ModNode = FlowNode<{ m: Module; dim: boolean; hl: boolean }, 'mod'>;

function ModuleNode({ data }: NodeProps<ModNode>) {
  const { m, dim, hl } = data;
  return (
    <div className={`mod-node ${dim ? 'dim' : ''} ${hl ? 'hl' : ''}`} style={{ ['--kind' as string]: KIND_COLORS[m.kind] }}>
      <Handle type="target" position={Position.Left} className="h" />
      <div className="mn-name">{m.name}</div>
      <div className="mn-id">{m.id}</div>
      <div className="mn-meta">
        <span className="mn-kind">{m.kind}</span>
        {m.files.length > 1 ? `${m.files.length} files · ` : ''}
        {m.loc.toLocaleString()} lines
      </div>
      <Handle type="source" position={Position.Right} className="h" />
    </div>
  );
}

const nodeTypes = { mod: ModuleNode };

function layout(a: Analysis, dir: Dir) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: dir, nodesep: 28, ranksep: dir === 'LR' ? 90 : 60, marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));
  a.modules.forEach((m) => g.setNode(m.id, { width: W, height: H }));
  // Lay out "used by" → "uses" so foundations end up on the right/bottom.
  a.edges.forEach((e) => g.setEdge(e.from, e.to));
  dagre.layout(g);
  const pos = new Map(a.modules.map((m) => [m.id, g.node(m.id)]));
  const { width = 1, height = 1 } = g.graph();
  return Object.assign(pos, { width, height });
}

/** Pick the direction whose drawing fills the (≈3:2) map frame best, so boxes stay legible. */
function bestDir(a: Analysis): Dir {
  const scale = (d: Dir) => {
    const l = layout(a, d);
    return Math.min(900 / l.width, 600 / l.height);
  };
  return scale('TB') > scale('LR') * 1.15 ? 'TB' : 'LR';
}

export function ArchMap(props: { a: Analysis; focus: string | null; onFocus: (id: string | null) => void }) {
  return (
    <ReactFlowProvider>
      <MapInner {...props} />
    </ReactFlowProvider>
  );
}

function MapInner({ a, focus, onFocus }: { a: Analysis; focus: string | null; onFocus: (id: string | null) => void }) {
  const [dir, setDir] = useState<Dir>(() => bestDir(a));
  const [hover, setHover] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const flow = useReactFlow();
  const pos = useMemo(() => layout(a, dir), [a, dir]);
  const active = hover ?? focus;

  const neighbors = useMemo(() => {
    if (!active) return null;
    const s = new Set([active]);
    a.edges.forEach((e) => {
      if (e.from === active) s.add(e.to);
      if (e.to === active) s.add(e.from);
    });
    return s;
  }, [a, active]);

  const maxW = Math.max(1, ...a.edges.map((e) => e.weight));
  const dense = a.edges.length > 24;
  const nodes: ModNode[] = a.modules.map((m) => {
    const p = pos.get(m.id)!;
    return {
      id: m.id,
      type: 'mod',
      position: { x: p.x - W / 2, y: p.y - H / 2 },
      data: { m, dim: !!neighbors && !neighbors.has(m.id), hl: m.id === focus },
      sourcePosition: dir === 'LR' ? Position.Right : Position.Bottom,
      targetPosition: dir === 'LR' ? Position.Left : Position.Top,
    };
  });
  const edges: FlowEdge[] = a.edges.map((e) => {
    const on = !!active && (e.from === active || e.to === active);
    return {
      id: `${e.from}->${e.to}`,
      source: e.from,
      target: e.to,
      // Orthogonal routing reads well for sparse maps; dense ones turn into a grid of overlapping lines.
      type: dense ? 'default' : 'smoothstep',
      animated: on,
      label: on ? String(e.weight) : undefined,
      style: {
        strokeWidth: 1 + (e.weight / maxW) * 3,
        stroke: on ? 'var(--signal)' : 'var(--edge)',
        opacity: active ? (on ? 0.95 : 0.08) : dense ? 0.32 : 0.9,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color: on ? 'var(--signal)' : 'var(--edge)', width: 14, height: 14 },
    };
  });

  useEffect(() => {
    const t = setTimeout(() => {
      if (focus) flow.fitView({ nodes: [{ id: focus }], maxZoom: 1.1, duration: 400, padding: 0.8 });
      else flow.fitView({ duration: 300, padding: 0.12 });
    }, 50);
    return () => clearTimeout(t);
  }, [dir, focus, flow]);

  const selected = a.modules.find((m) => m.id === focus);

  const copyMermaid = async () => {
    const id = (s: string) => 'm' + Math.abs([...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)).toString(36);
    const lines = [`flowchart ${dir}`];
    a.modules.forEach((m) => lines.push(`  ${id(m.id)}["${m.name.replace(/"/g, "'")}<br/><small>${m.id}</small>"]`));
    a.edges.forEach((e) => lines.push(`  ${id(e.from)} --> ${id(e.to)}`));
    await navigator.clipboard.writeText(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="map-wrap">
      <div className="map card">
        <div className="map-tools">
          <span className="muted small">Arrows point from a module to what it imports · hover to trace · click for details</span>
          <div className="row gap">
            <button className="btn sm" onClick={() => setDir(dir === 'LR' ? 'TB' : 'LR')}>{dir === 'LR' ? 'Vertical' : 'Horizontal'}</button>
            <button className="btn sm" onClick={copyMermaid}>{copied ? 'Copied ✓' : 'Copy as Mermaid'}</button>
          </div>
        </div>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.15}
          proOptions={{ hideAttribution: true }}
          onNodeMouseEnter={(_, n) => setHover(n.id)}
          onNodeMouseLeave={() => setHover(null)}
          onNodeClick={(_, n) => onFocus(n.id === focus ? null : n.id)}
          onPaneClick={() => onFocus(null)}
          nodesConnectable={false}
          nodesDraggable
        >
          <Background variant={BackgroundVariant.Lines} gap={24} lineWidth={1} color="var(--grid)" />
          <Controls showInteractive={false} />
        </ReactFlow>
        <div className="legend-row">
          {Object.entries(KIND_COLORS)
            .filter(([k]) => a.modules.some((m) => m.kind === k))
            .map(([k, c]) => <span key={k}><i style={{ background: c }} />{k}</span>)}
        </div>
      </div>

      <aside className="sheet side-panel">
        {selected ? (
          <ModulePanel a={a} m={selected} onFocus={onFocus} />
        ) : (
          <div className="muted">
            <h3>Select a module</h3>
            <p className="small">Click any box to see what it does, its key files, and what it depends on.</p>
            <p className="small">
              {a.modules.length} modules · {a.edges.reduce((s, e) => s + e.weight, 0).toLocaleString()} cross-module imports, all resolved by static analysis.
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}

function ModulePanel({ a, m, onFocus }: { a: Analysis; m: Module; onFocus: (id: string) => void }) {
  const uses = a.edges.filter((e) => e.from === m.id).sort((x, y) => y.weight - x.weight);
  const usedBy = a.edges.filter((e) => e.to === m.id).sort((x, y) => y.weight - x.weight);
  const name = (id: string) => a.modules.find((x) => x.id === id)?.name ?? id;
  return (
    <div className="panel">
      <span className="kind-tag" style={{ background: KIND_COLORS[m.kind] }}>{m.kind}</span>
      <h3>{m.name}</h3>
      <div className="mono tiny muted">{m.id}</div>
      {m.role && <p>{m.role}</p>}
      <h4>Key files</h4>
      <ul className="plain files">
        {m.files.slice(0, 12).map((f) => (
          <li key={f.path}>
            <FileLink a={a} path={f.path}>{m.files.length === 1 ? f.path : f.path.slice(m.id.length + 1) || f.path}</FileLink>
            <span className="muted tiny">{f.loc} lines{f.inDegree ? ` · ${f.inDegree}↙` : ''}</span>
          </li>
        ))}
        {m.files.length > 12 && <li className="muted tiny">+ {m.files.length - 12} more</li>}
      </ul>
      {uses.length > 0 && (
        <>
          <h4>Depends on</h4>
          <div className="chips">
            {uses.map((e) => <button key={e.to} className="chip btnish" onClick={() => onFocus(e.to)}>{name(e.to)} <span className="muted">{e.weight}</span></button>)}
          </div>
        </>
      )}
      {usedBy.length > 0 && (
        <>
          <h4>Used by</h4>
          <div className="chips">
            {usedBy.map((e) => <button key={e.from} className="chip btnish" onClick={() => onFocus(e.from)}>{name(e.from)} <span className="muted">{e.weight}</span></button>)}
          </div>
        </>
      )}
    </div>
  );
}
