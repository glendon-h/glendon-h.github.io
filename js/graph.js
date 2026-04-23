// Two render targets: the main graph view (force layout or hierarchy),
// and a tiny mini-graph in the interview side panel that stays intentionally
// fuzzy during the session.

import { TRUNKS, trunkById } from "./taxonomy.js";

const TRUNK_COLOR = {
  abilities: "#c9a15a",
  skills: "#7ac0d4",
  knowledge: "#8ab17d",
  "work-styles": "#e0b05f",
  interests: "#b48ead",
  contexts: "#e07a5f"
};

const CONFIDENCE_STYLE = {
  demonstrated: { opacity: 1.0, dashed: false, fill: true },
  inferred:     { opacity: 0.55, dashed: false, fill: true },
  low:          { opacity: 0.8, dashed: true, fill: false },
  needs_evidence:{ opacity: 0.6, dashed: false, fill: false },
  aspirational: { opacity: 0.75, dashed: true, fill: true, aspirational: true }
};

// Build a unified node/link list, injecting trunk and branch pseudo-nodes
// so trunks always show even without leaves.
function buildGraphData(state, { includeAspirational = true, includeCross = true } = {}) {
  const nodes = [];
  const links = [];
  const seen = new Set();

  for (const t of TRUNKS) {
    nodes.push({
      id: t.id, label: t.label, kind: "trunk", trunk: t.id, depth: 0,
      confidence: "demonstrated"
    });
    seen.add(t.id);
  }

  // Pull in branches only if they have children (keeps the graph from being cluttered).
  const branchesUsed = new Set();
  for (const n of state.graph.nodes) {
    if (n.branch) branchesUsed.add(n.branch);
  }
  for (const t of TRUNKS) {
    for (const b of t.branches) {
      if (!branchesUsed.has(b.id)) continue;
      nodes.push({
        id: b.id, label: b.label, kind: "branch", trunk: t.id, depth: 1,
        confidence: "inferred"
      });
      seen.add(b.id);
      links.push({ source: t.id, target: b.id, kind: "parent" });
    }
  }

  // Leaf nodes
  for (const n of state.graph.nodes) {
    if (!includeAspirational && n.isAspirational) continue;
    if (seen.has(n.id)) continue;
    nodes.push({
      id: n.id, label: n.label, kind: "leaf", trunk: n.trunk,
      branch: n.branch, depth: 2,
      confidence: n.confidence, isAspirational: !!n.isAspirational,
      legs: n.legs, evidenceSources: n.evidenceSources
    });
    seen.add(n.id);
    if (n.branch && seen.has(n.branch)) {
      links.push({ source: n.branch, target: n.id, kind: "parent" });
    } else if (n.trunk && seen.has(n.trunk)) {
      links.push({ source: n.trunk, target: n.id, kind: "parent" });
    }
  }

  // Cross-links
  if (includeCross) {
    for (const e of state.graph.edges) {
      if (!seen.has(e.source) || !seen.has(e.target)) continue;
      links.push({ source: e.source, target: e.target, kind: e.kind || "cross", note: e.note });
    }
  }

  return { nodes, links };
}

// ── Main graph renderer ────────────────────────────

export function renderGraph(container, state, opts = {}) {
  if (!window.d3) { container.innerHTML = '<p class="muted" style="padding:16px">Loading graph library…</p>'; return null; }
  const d3 = window.d3;
  container.innerHTML = "";
  const width = container.clientWidth || 800;
  const height = Math.max(container.clientHeight || 600, 560);

  const { nodes, links } = buildGraphData(state, opts);

  const svg = d3.select(container).append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("preserveAspectRatio", "xMidYMid meet");

  // Arrow marker for cross-links
  svg.append("defs").append("marker")
    .attr("id", "arrow-cross")
    .attr("viewBox", "0 -5 10 10")
    .attr("refX", 14).attr("refY", 0)
    .attr("markerWidth", 6).attr("markerHeight", 6)
    .attr("orient", "auto")
    .append("path")
    .attr("d", "M0,-4L8,0L0,4")
    .attr("fill", "#b48ead");

  const g = svg.append("g");
  const zoom = d3.zoom().scaleExtent([0.3, 3]).on("zoom", (ev) => g.attr("transform", ev.transform));
  svg.call(zoom);

  // Anchor trunks in a circle around center to guide the force layout
  const cx = width / 2, cy = height / 2;
  const trunkCount = TRUNKS.length;
  const R = Math.min(width, height) * 0.35;
  TRUNKS.forEach((t, i) => {
    const n = nodes.find(n => n.id === t.id);
    if (!n) return;
    const angle = (i / trunkCount) * Math.PI * 2 - Math.PI / 2;
    n.fx = cx + R * Math.cos(angle);
    n.fy = cy + R * Math.sin(angle);
  });

  const linkSel = g.append("g").selectAll("line").data(links).enter().append("line")
    .attr("class", d => "glink" + (d.kind === "cross" ? " cross" : ""))
    .attr("stroke-width", d => d.kind === "cross" ? 1.4 : 1.0)
    .attr("stroke-dasharray", d => d.kind === "cross" ? "4 3" : null)
    .attr("marker-end", d => d.kind === "cross" ? "url(#arrow-cross)" : null);

  const nodeSel = g.append("g").selectAll("g.gnode").data(nodes).enter().append("g")
    .attr("class", d => `gnode ${d.kind}${d.isAspirational ? " aspirational" : ""}`);

  nodeSel.append("circle")
    .attr("r", d => d.kind === "trunk" ? 16 : d.kind === "branch" ? 8 : 6)
    .attr("fill", d => {
      const base = TRUNK_COLOR[d.trunk] || "#888";
      const s = CONFIDENCE_STYLE[d.confidence] || CONFIDENCE_STYLE.needs_evidence;
      if (!s.fill) return "transparent";
      return base;
    })
    .attr("stroke", d => TRUNK_COLOR[d.trunk] || "#888")
    .attr("stroke-width", d => (CONFIDENCE_STYLE[d.confidence]?.dashed) ? 1.5 : 1.2)
    .attr("stroke-dasharray", d => (CONFIDENCE_STYLE[d.confidence]?.dashed) ? "3 2" : null)
    .attr("opacity", d => CONFIDENCE_STYLE[d.confidence]?.opacity ?? 1);

  nodeSel.append("text")
    .attr("dx", d => d.kind === "trunk" ? 20 : 10)
    .attr("dy", 4)
    .text(d => d.label);

  nodeSel.on("click", (ev, d) => {
    ev.stopPropagation();
    nodeSel.classed("selected", n => n.id === d.id);
    if (opts.onSelect) opts.onSelect(d);
  });

  const sim = d3.forceSimulation(nodes)
    .force("link", d3.forceLink(links).id(d => d.id).distance(l => l.kind === "cross" ? 120 : 60).strength(l => l.kind === "cross" ? 0.15 : 0.6))
    .force("charge", d3.forceManyBody().strength(d => d.kind === "trunk" ? -400 : d.kind === "branch" ? -120 : -80))
    .force("center", d3.forceCenter(cx, cy))
    .force("collision", d3.forceCollide().radius(d => d.kind === "trunk" ? 30 : 18));

  nodeSel.call(
    d3.drag()
      .on("start", (ev, d) => { if (!ev.active) sim.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
      .on("drag", (ev, d) => { d.fx = ev.x; d.fy = ev.y; })
      .on("end", (ev, d) => {
        if (!ev.active) sim.alphaTarget(0);
        if (d.kind !== "trunk") { d.fx = null; d.fy = null; }
      })
  );

  sim.on("tick", () => {
    linkSel
      .attr("x1", d => d.source.x).attr("y1", d => d.source.y)
      .attr("x2", d => d.target.x).attr("y2", d => d.target.y);
    nodeSel.attr("transform", d => `translate(${d.x},${d.y})`);
  });

  return { svg, sim, data: { nodes, links } };
}

// ── Tiny fuzzy mini-graph for the interview side panel ──

export function renderMiniGraph(container, state) {
  if (!window.d3) return;
  const d3 = window.d3;
  container.innerHTML = "";
  const width = container.clientWidth || 260;
  const height = container.clientHeight || 160;
  const { nodes, links } = buildGraphData(state);

  const svg = d3.select(container).append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`);

  svg.append("rect")
    .attr("x", 0).attr("y", 0).attr("width", width).attr("height", height)
    .attr("fill", "transparent");

  // Intentionally blurred to discourage mid-interview fixation.
  const g = svg.append("g").attr("filter", "blur(0.6px)").attr("opacity", 0.9);

  const sim = d3.forceSimulation(nodes.map(n => ({ ...n })))
    .force("link", d3.forceLink(links.map(l => ({ ...l }))).id(d => d.id).distance(30))
    .force("charge", d3.forceManyBody().strength(-40))
    .force("center", d3.forceCenter(width / 2, height / 2))
    .stop();
  for (let i = 0; i < 80; i++) sim.tick();

  const simNodes = sim.nodes();
  const simLinks = sim.force("link").links();

  g.selectAll("line").data(simLinks).enter().append("line")
    .attr("x1", d => d.source.x).attr("y1", d => d.source.y)
    .attr("x2", d => d.target.x).attr("y2", d => d.target.y)
    .attr("stroke", d => d.kind === "cross" ? "#b48ead" : "#3a4050")
    .attr("stroke-width", 1)
    .attr("stroke-opacity", 0.7);

  g.selectAll("circle").data(simNodes).enter().append("circle")
    .attr("cx", d => d.x).attr("cy", d => d.y)
    .attr("r", d => d.kind === "trunk" ? 5 : d.kind === "branch" ? 3 : 2.5)
    .attr("fill", d => TRUNK_COLOR[d.trunk] || "#888")
    .attr("opacity", d => d.confidence === "needs_evidence" ? 0.4 : 0.85);
}

// ── SVG export ──

export function graphSVGString(container) {
  const svgEl = container.querySelector("svg");
  if (!svgEl) return "";
  const clone = svgEl.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  // Inline a small style so exported file renders standalone
  const style = document.createElement("style");
  style.textContent = `
    .glink { stroke: #3a4050; }
    .glink.cross { stroke: #b48ead; stroke-dasharray: 4 3; }
    .gnode text { font-family: sans-serif; font-size: 11px; fill: #333; }
    .gnode.trunk text { font-weight: 600; font-size: 13px; }
    svg { background: #fafaf7; }
  `;
  clone.insertBefore(style, clone.firstChild);
  return new XMLSerializer().serializeToString(clone);
}
