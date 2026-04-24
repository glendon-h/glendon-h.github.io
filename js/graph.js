// Cinematic force-directed constellation. The graph is the product's hero —
// this module renders it with gradient halos, glowing nodes, particle flow on
// cross-links, staggered entrance, and neighborhood focus on hover.

import { TRUNKS } from "./taxonomy.js";

const TRUNK_COLOR = {
  abilities: "#c9a15a",
  skills: "#7ac0d4",
  knowledge: "#8ab17d",
  "work-styles": "#e0b05f",
  interests: "#b48ead",
  contexts: "#e07a5f"
};
const TRUNK_GLOW = {
  abilities: "#e6c287",
  skills: "#a6dce8",
  knowledge: "#b3cfa6",
  "work-styles": "#f3cd85",
  interests: "#d3b5ca",
  contexts: "#f0a389"
};

let _timer = null;
let _sim = null;
let _miniTimer = null;

function buildGraphData(state, { includeAspirational = true, includeCross = true } = {}) {
  const nodes = [];
  const links = [];
  const seen = new Set();

  for (const t of TRUNKS) {
    nodes.push({ id: t.id, label: t.label, kind: "trunk", trunk: t.id, depth: 0, confidence: "demonstrated" });
    seen.add(t.id);
  }
  const branchesUsed = new Set();
  for (const n of state.graph.nodes) if (n.branch) branchesUsed.add(n.branch);
  for (const t of TRUNKS) {
    for (const b of t.branches) {
      if (!branchesUsed.has(b.id)) continue;
      nodes.push({ id: b.id, label: b.label, kind: "branch", trunk: t.id, depth: 1, confidence: "inferred" });
      seen.add(b.id);
      links.push({ source: t.id, target: b.id, kind: "parent" });
    }
  }
  for (const n of state.graph.nodes) {
    if (!includeAspirational && n.isAspirational) continue;
    if (seen.has(n.id)) continue;
    nodes.push({
      id: n.id, label: n.label, kind: "leaf", trunk: n.trunk, branch: n.branch, depth: 2,
      confidence: n.confidence, isAspirational: !!n.isAspirational,
      legs: n.legs, evidenceSources: n.evidenceSources
    });
    seen.add(n.id);
    if (n.branch && seen.has(n.branch)) links.push({ source: n.branch, target: n.id, kind: "parent" });
    else if (n.trunk && seen.has(n.trunk)) links.push({ source: n.trunk, target: n.id, kind: "parent" });
  }
  if (includeCross) {
    for (const e of state.graph.edges) {
      if (!seen.has(e.source) || !seen.has(e.target)) continue;
      links.push({ source: e.source, target: e.target, kind: e.kind || "cross", note: e.note });
    }
  }
  return { nodes, links };
}

function buildAdjacency(nodes, links) {
  const m = {};
  for (const n of nodes) m[n.id] = new Set();
  for (const l of links) {
    const s = typeof l.source === "string" ? l.source : l.source.id;
    const t = typeof l.target === "string" ? l.target : l.target.id;
    m[s]?.add(t);
    m[t]?.add(s);
  }
  return m;
}

export function renderGraph(container, state, opts = {}) {
  if (!window.d3) {
    container.innerHTML = '<p class="muted" style="padding:16px">Loading graph library…</p>';
    return null;
  }
  const d3 = window.d3;
  _timer?.stop();
  _sim?.stop();
  container.innerHTML = "";

  const width = container.clientWidth || 960;
  const height = Math.max(container.clientHeight || 640, 640);

  const { nodes, links } = buildGraphData(state, opts);

  const svg = d3.select(container).append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("preserveAspectRatio", "xMidYMid meet")
    .attr("class", "paar-graph");

  const defs = svg.append("defs");

  // Background radial gradient
  const bg = defs.append("radialGradient").attr("id", "bg-grad").attr("cx", "50%").attr("cy", "50%").attr("r", "75%");
  bg.append("stop").attr("offset", "0%").attr("stop-color", "#1a1f2b");
  bg.append("stop").attr("offset", "65%").attr("stop-color", "#0f1114");
  bg.append("stop").attr("offset", "100%").attr("stop-color", "#07090c");

  // Dot pattern
  const pat = defs.append("pattern").attr("id", "dots").attr("width", 26).attr("height", 26).attr("patternUnits", "userSpaceOnUse");
  pat.append("circle").attr("cx", 1).attr("cy", 1).attr("r", 0.7).attr("fill", "#2a2f3a").attr("opacity", 0.55);

  // Glow filter (strong) for cross-links
  const glow = defs.append("filter").attr("id", "glow").attr("x", "-60%").attr("y", "-60%").attr("width", "220%").attr("height", "220%");
  glow.append("feGaussianBlur").attr("stdDeviation", "3.5").attr("result", "coloredBlur");
  const glowMerge = glow.append("feMerge");
  glowMerge.append("feMergeNode").attr("in", "coloredBlur");
  glowMerge.append("feMergeNode").attr("in", "SourceGraphic");

  // Soft glow for nodes
  const soft = defs.append("filter").attr("id", "soft-glow").attr("x", "-60%").attr("y", "-60%").attr("width", "220%").attr("height", "220%");
  soft.append("feGaussianBlur").attr("stdDeviation", "2").attr("result", "b");
  const softMerge = soft.append("feMerge");
  softMerge.append("feMergeNode").attr("in", "b");
  softMerge.append("feMergeNode").attr("in", "SourceGraphic");

  // Trunk radial + halo gradients
  for (const t of TRUNKS) {
    const g = defs.append("radialGradient").attr("id", `trunk-${t.id}`).attr("cx", "32%").attr("cy", "30%").attr("r", "75%");
    g.append("stop").attr("offset", "0%").attr("stop-color", TRUNK_GLOW[t.id]);
    g.append("stop").attr("offset", "75%").attr("stop-color", TRUNK_COLOR[t.id]);
    g.append("stop").attr("offset", "100%").attr("stop-color", TRUNK_COLOR[t.id]).attr("stop-opacity", 0.85);

    const h = defs.append("radialGradient").attr("id", `halo-${t.id}`).attr("cx", "50%").attr("cy", "50%").attr("r", "50%");
    h.append("stop").attr("offset", "0%").attr("stop-color", TRUNK_COLOR[t.id]).attr("stop-opacity", 0.4);
    h.append("stop").attr("offset", "60%").attr("stop-color", TRUNK_COLOR[t.id]).attr("stop-opacity", 0.1);
    h.append("stop").attr("offset", "100%").attr("stop-color", TRUNK_COLOR[t.id]).attr("stop-opacity", 0);
  }

  // Background layers
  svg.append("rect").attr("width", width).attr("height", height).attr("fill", "url(#bg-grad)");
  svg.append("rect").attr("width", width).attr("height", height).attr("fill", "url(#dots)").attr("opacity", 0.7);

  const viewport = svg.append("g").attr("class", "viewport");
  const zoom = d3.zoom().scaleExtent([0.35, 3]).on("zoom", (ev) => viewport.attr("transform", ev.transform));
  svg.call(zoom).on("dblclick.zoom", null);

  // Cross-link gradients (created per edge so they track endpoints)
  const crossLinks = links.filter(l => l.kind === "cross");
  crossLinks.forEach((l, i) => {
    const srcId = typeof l.source === "string" ? l.source : l.source.id;
    const tgtId = typeof l.target === "string" ? l.target : l.target.id;
    const s = nodes.find(n => n.id === srcId);
    const t = nodes.find(n => n.id === tgtId);
    const sc = TRUNK_COLOR[s?.trunk] || "#b48ead";
    const tc = TRUNK_COLOR[t?.trunk] || "#b48ead";
    const g = defs.append("linearGradient").attr("id", `cross-grad-${i}`).attr("gradientUnits", "userSpaceOnUse");
    g.append("stop").attr("offset", "0%").attr("stop-color", sc);
    g.append("stop").attr("offset", "50%").attr("stop-color", "#e8d8f0");
    g.append("stop").attr("offset", "100%").attr("stop-color", tc);
    l._gradId = `cross-grad-${i}`;
  });

  // Layers
  const haloLayer = viewport.append("g").attr("class", "halo-layer");
  const linkLayer = viewport.append("g").attr("class", "link-layer");
  const crossLayer = viewport.append("g").attr("class", "cross-layer");
  const particleLayer = viewport.append("g").attr("class", "particle-layer");
  const nodeLayer = viewport.append("g").attr("class", "node-layer");

  // Pin trunks on an orbit
  const cx = width / 2, cy = height / 2;
  const R = Math.min(width, height) * 0.34;
  TRUNKS.forEach((t, i) => {
    const n = nodes.find(n => n.id === t.id);
    if (!n) return;
    const a = (i / TRUNKS.length) * Math.PI * 2 - Math.PI / 2;
    n.fx = cx + R * Math.cos(a);
    n.fy = cy + R * Math.sin(a);
  });

  // Halos behind trunks
  const trunkNodes = nodes.filter(n => n.kind === "trunk");
  const halos = haloLayer.selectAll("g.halo-group").data(trunkNodes).enter()
    .append("g").attr("class", "halo-group");
  halos.append("circle").attr("class", "halo halo-1").attr("r", 62).attr("fill", d => `url(#halo-${d.trunk})`);
  halos.append("circle").attr("class", "halo halo-2").attr("r", 44).attr("fill", d => `url(#halo-${d.trunk})`);
  halos.append("circle").attr("class", "halo halo-3").attr("r", 30).attr("fill", d => `url(#halo-${d.trunk})`);

  // Parent links
  const parentLinks = links.filter(l => l.kind === "parent");
  const linkSel = linkLayer.selectAll("line").data(parentLinks).enter().append("line")
    .attr("class", "glink parent")
    .attr("stroke", d => {
      const id = typeof d.source === "string" ? d.source : d.source.id;
      const s = nodes.find(n => n.id === id);
      return TRUNK_COLOR[s?.trunk] || "#3a4050";
    })
    .attr("stroke-opacity", 0.35)
    .attr("stroke-width", 1);

  // Cross-links
  const crossSel = crossLayer.selectAll("line").data(crossLinks).enter().append("line")
    .attr("class", "glink cross")
    .attr("stroke", d => `url(#${d._gradId})`)
    .attr("stroke-width", 1.8)
    .attr("stroke-linecap", "round")
    .attr("filter", "url(#glow)");

  // Particles on cross-links
  const particles = [];
  crossLinks.forEach(link => {
    for (let k = 0; k < 2; k++) {
      particles.push({
        link,
        offset: (k / 2 + Math.random() * 0.3) % 1,
        speed: 0.22 + Math.random() * 0.15,
        size: 2 + Math.random() * 0.8
      });
    }
  });
  const particleSel = particleLayer.selectAll("circle").data(particles).enter().append("circle")
    .attr("r", p => p.size)
    .attr("fill", "#f2e8ff")
    .attr("opacity", 0.9)
    .attr("filter", "url(#glow)");

  // Nodes: outer anchor for position, inner group for entrance + hover transforms
  const nodeSel = nodeLayer.selectAll("g.gnode-anchor").data(nodes).enter().append("g")
    .attr("class", d => `gnode-anchor ${d.kind}${d.isAspirational ? " aspirational" : ""}`)
    .style("--i", (d, i) => i);

  const nodeInner = nodeSel.append("g")
    .attr("class", d => `gnode ${d.kind} conf-${d.confidence || "inferred"}${d.isAspirational ? " aspirational" : ""}`)
    .style("animation-delay", (d, i) => `${Math.min(i * 25, 800)}ms`);

  nodeInner.each(function(d) {
    const g = d3.select(this);
    if (d.kind === "trunk") {
      g.append("circle").attr("class", "core").attr("r", 20)
        .attr("fill", `url(#trunk-${d.trunk})`)
        .attr("stroke", "#fff").attr("stroke-opacity", 0.18).attr("stroke-width", 1.2);
      g.append("text").attr("class", "label trunk-label").attr("y", 38).text(d.label);
    } else if (d.kind === "branch") {
      g.append("circle").attr("class", "core-ring").attr("r", 14).attr("fill", "none")
        .attr("stroke", TRUNK_COLOR[d.trunk]).attr("stroke-opacity", 0.3).attr("stroke-width", 1);
      g.append("circle").attr("class", "core").attr("r", 8)
        .attr("fill", TRUNK_COLOR[d.trunk]).attr("fill-opacity", 0.9)
        .attr("filter", "url(#soft-glow)");
      g.append("text").attr("class", "label branch-label").attr("y", 24).text(d.label);
    } else {
      const c = d.confidence;
      const color = TRUNK_COLOR[d.trunk] || "#888";
      if (c === "demonstrated") {
        g.append("circle").attr("class", "core demo").attr("r", 7).attr("fill", color).attr("filter", "url(#glow)");
        g.append("circle").attr("class", "inner-dot").attr("r", 2.2).attr("fill", "#fff").attr("fill-opacity", 0.9);
      } else if (c === "inferred") {
        g.append("circle").attr("class", "core").attr("r", 6).attr("fill", color).attr("fill-opacity", 0.55).attr("filter", "url(#soft-glow)");
      } else if (c === "low") {
        g.append("circle").attr("class", "core").attr("r", 6).attr("fill", "none")
          .attr("stroke", color).attr("stroke-width", 1.4).attr("stroke-dasharray", "3 2");
      } else if (c === "aspirational") {
        g.append("circle").attr("class", "core").attr("r", 6).attr("fill", color).attr("fill-opacity", 0.2)
          .attr("stroke", color).attr("stroke-width", 1.3).attr("stroke-dasharray", "3 2");
      } else {
        g.append("circle").attr("class", "core").attr("r", 6).attr("fill", "none")
          .attr("stroke", "#7c8290").attr("stroke-width", 1);
        g.append("text").attr("class", "glyph").attr("y", 3).attr("text-anchor", "middle")
          .attr("fill", "#7c8290").attr("font-size", 9).text("?");
      }
      g.append("text").attr("class", "label leaf-label").attr("y", 18).text(d.label);
    }
  });

  // Neighborhood focus (hover / select)
  const adj = buildAdjacency(nodes, links);
  let selectedId = null;

  function applyFocus(focusId) {
    const set = focusId ? new Set([focusId, ...(adj[focusId] || [])]) : null;
    nodeSel
      .classed("dim", d => !!set && !set.has(d.id))
      .classed("hot", d => !!set && d.id === focusId)
      .classed("neighbor", d => !!set && set.has(d.id) && d.id !== focusId);
    linkSel.classed("dim", d => {
      if (!set) return false;
      const s = d.source.id ?? d.source, t = d.target.id ?? d.target;
      return !(set.has(s) && set.has(t));
    });
    crossSel
      .classed("dim", d => {
        if (!set) return false;
        const s = d.source.id ?? d.source, t = d.target.id ?? d.target;
        return !(set.has(s) && set.has(t));
      })
      .classed("hot", d => {
        if (!focusId) return false;
        const s = d.source.id ?? d.source, t = d.target.id ?? d.target;
        return s === focusId || t === focusId;
      });
  }

  nodeSel
    .on("mouseenter", (ev, d) => { if (!selectedId) applyFocus(d.id); })
    .on("mouseleave", () => { applyFocus(selectedId); })
    .on("click", (ev, d) => {
      ev.stopPropagation();
      selectedId = d.id === selectedId ? null : d.id;
      nodeSel.classed("selected", n => n.id === selectedId);
      applyFocus(selectedId);
      if (selectedId) zoomToNode(d);
      else svg.transition().duration(600).call(zoom.transform, d3.zoomIdentity);
      if (opts.onSelect) opts.onSelect(d);
    });

  svg.on("click", () => {
    selectedId = null;
    nodeSel.classed("selected", false);
    applyFocus(null);
  });

  function zoomToNode(d) {
    const scale = d.kind === "leaf" ? 1.7 : d.kind === "branch" ? 1.35 : 1.15;
    const t = d3.zoomIdentity.translate(width / 2 - d.x * scale, height / 2 - d.y * scale).scale(scale);
    svg.transition().duration(700).ease(d3.easeCubicInOut).call(zoom.transform, t);
  }

  // Force sim
  const sim = d3.forceSimulation(nodes)
    .force("link", d3.forceLink(links).id(d => d.id)
      .distance(l => l.kind === "cross" ? 150 : (l.source.kind === "trunk" ? 75 : 55))
      .strength(l => l.kind === "cross" ? 0.1 : 0.7))
    .force("charge", d3.forceManyBody().strength(d => d.kind === "trunk" ? -480 : d.kind === "branch" ? -160 : -95))
    .force("center", d3.forceCenter(cx, cy).strength(0.04))
    .force("collision", d3.forceCollide().radius(d => d.kind === "trunk" ? 34 : d.kind === "branch" ? 20 : 13))
    .alphaDecay(0.018);
  _sim = sim;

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
    halos.attr("transform", d => `translate(${d.x},${d.y})`);
    linkSel
      .attr("x1", d => d.source.x).attr("y1", d => d.source.y)
      .attr("x2", d => d.target.x).attr("y2", d => d.target.y);
    crossSel
      .attr("x1", d => d.source.x).attr("y1", d => d.source.y)
      .attr("x2", d => d.target.x).attr("y2", d => d.target.y);
    crossLinks.forEach((l, i) => {
      d3.select(`#cross-grad-${i}`)
        .attr("x1", l.source.x).attr("y1", l.source.y)
        .attr("x2", l.target.x).attr("y2", l.target.y);
    });
    nodeSel.attr("transform", d => `translate(${d.x},${d.y})`);
  });

  // Particles + subtle parent-link dash flow
  _timer = d3.timer((elapsed) => {
    const sec = elapsed * 0.001;
    particleSel
      .attr("cx", p => {
        const t = (sec * p.speed + p.offset) % 1;
        return p.link.source.x + (p.link.target.x - p.link.source.x) * t;
      })
      .attr("cy", p => {
        const t = (sec * p.speed + p.offset) % 1;
        return p.link.source.y + (p.link.target.y - p.link.source.y) * t;
      });
  });

  return { svg, sim, data: { nodes, links } };
}

// ── Mini-graph (interview side panel): intentionally fuzzy per spec, but alive ──

export function renderMiniGraph(container, state) {
  if (!window.d3) return;
  const d3 = window.d3;
  _miniTimer?.stop();
  container.innerHTML = "";
  const width = container.clientWidth || 260;
  const height = container.clientHeight || 160;
  const { nodes, links } = buildGraphData(state);

  const svg = d3.select(container).append("svg").attr("viewBox", `0 0 ${width} ${height}`);
  const defs = svg.append("defs");
  const blur = defs.append("filter").attr("id", "mini-blur");
  blur.append("feGaussianBlur").attr("stdDeviation", 0.7);

  const g = svg.append("g").attr("filter", "url(#mini-blur)");

  const simNodes = nodes.map(n => ({ ...n }));
  const simLinks = links.map(l => ({ ...l }));
  const sim = d3.forceSimulation(simNodes)
    .force("link", d3.forceLink(simLinks).id(d => d.id).distance(28))
    .force("charge", d3.forceManyBody().strength(-38))
    .force("center", d3.forceCenter(width / 2, height / 2))
    .force("collision", d3.forceCollide().radius(4))
    .stop();
  for (let i = 0; i < 90; i++) sim.tick();

  const linkG = g.selectAll("line").data(simLinks).enter().append("line")
    .attr("x1", d => d.source.x).attr("y1", d => d.source.y)
    .attr("x2", d => d.target.x).attr("y2", d => d.target.y)
    .attr("stroke", d => d.kind === "cross" ? "#b48ead" : "#3a4050")
    .attr("stroke-width", 1)
    .attr("stroke-opacity", d => d.kind === "cross" ? 0.7 : 0.45);

  const circles = g.selectAll("circle").data(simNodes).enter().append("circle")
    .attr("cx", d => d.x).attr("cy", d => d.y)
    .attr("r", d => d.kind === "trunk" ? 5 : d.kind === "branch" ? 3 : 2.5)
    .attr("fill", d => TRUNK_COLOR[d.trunk] || "#888")
    .attr("opacity", d => d.confidence === "needs_evidence" ? 0.35 : 0.85);

  // Slow drift — barely perceptible
  _miniTimer = d3.timer((elapsed) => {
    const phase = elapsed * 0.0003;
    circles.attr("opacity", (d, i) => {
      const base = d.confidence === "needs_evidence" ? 0.3 : 0.75;
      return base + Math.sin(phase + i) * 0.15;
    });
  });
}

export function graphSVGString(container) {
  const svgEl = container.querySelector("svg");
  if (!svgEl) return "";
  const clone = svgEl.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const style = document.createElement("style");
  style.textContent = `
    .glink.parent { stroke-opacity: 0.45; }
    .glink.cross { filter: none; stroke-width: 2; stroke-dasharray: 4 3; }
    .gnode text.label { font-family: sans-serif; font-size: 11px; fill: #cbd0db; }
    .gnode.trunk text.label { font-size: 13px; font-weight: 600; fill: #fff; }
    .halo { opacity: 0.4; }
  `;
  clone.insertBefore(style, clone.firstChild);
  return new XMLSerializer().serializeToString(clone);
}
