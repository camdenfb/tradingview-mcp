/**
 * Core drawing logic.
 */
import { evaluate as _evaluate, getChartApi as _getChartApi, safeString, requireFinite } from '../connection.js';

function _resolve(deps) {
  return { evaluate: deps?.evaluate || _evaluate, getChartApi: deps?.getChartApi || _getChartApi };
}

export async function drawShape({ shape, point, point2, overrides: overridesRaw, text, _deps }) {
  const { evaluate, getChartApi } = _resolve(_deps);
  const overrides = overridesRaw ? (typeof overridesRaw === 'string' ? JSON.parse(overridesRaw) : overridesRaw) : {};
  const apiPath = await getChartApi();
  const overridesStr = JSON.stringify(overrides || {});
  const textStr = text ? JSON.stringify(text) : '""';

  const p1time = requireFinite(point.time, 'point.time');
  const p1price = requireFinite(point.price, 'point.price');

  const before = await evaluate(`${apiPath}.getAllShapes().map(function(s) { return s.id; })`);

  if (point2) {
    const p2time = requireFinite(point2.time, 'point2.time');
    const p2price = requireFinite(point2.price, 'point2.price');
    await evaluate(`
      ${apiPath}.createMultipointShape(
        [{ time: ${p1time}, price: ${p1price} }, { time: ${p2time}, price: ${p2price} }],
        { shape: ${safeString(shape)}, overrides: ${overridesStr}, text: ${textStr} }
      )
    `);
  } else {
    await evaluate(`
      ${apiPath}.createShape(
        { time: ${p1time}, price: ${p1price} },
        { shape: ${safeString(shape)}, overrides: ${overridesStr}, text: ${textStr} }
      )
    `);
  }

  await new Promise(r => setTimeout(r, 200));
  const after = await evaluate(`${apiPath}.getAllShapes().map(function(s) { return s.id; })`);
  const newId = (after || []).find(id => !(before || []).includes(id)) || null;
  const result = { entity_id: newId };
  return { success: true, shape, entity_id: result?.entity_id };
}

export async function listDrawings() {
  const apiPath = await _getChartApi();
  const shapes = await _evaluate(`
    (function() {
      var api = ${apiPath};
      var all = api.getAllShapes();
      return all.map(function(s) { return { id: s.id, name: s.name }; });
    })()
  `);
  return { success: true, count: shapes?.length || 0, shapes: shapes || [] };
}

export async function getProperties({ entity_id }) {
  const apiPath = await _getChartApi();
  const result = await _evaluate(`
    (function() {
      var api = ${apiPath};
      var eid = ${safeString(entity_id)};
      var props = { entity_id: eid };
      var shape = api.getShapeById(eid);
      if (!shape) return { error: 'Shape not found: ' + eid };
      var methods = [];
      try { for (var key in shape) { if (typeof shape[key] === 'function') methods.push(key); } props.available_methods = methods; } catch(e) {}
      try { var pts = shape.getPoints(); if (pts) props.points = pts; } catch(e) { props.points_error = e.message; }
      try { var ovr = shape.getProperties(); if (ovr) props.properties = ovr; } catch(e) {
        try { var ovr2 = shape.properties(); if (ovr2) props.properties = ovr2; } catch(e2) { props.properties_error = e2.message; }
      }
      try { props.visible = shape.isVisible(); } catch(e) {}
      try { props.locked = shape.isLocked(); } catch(e) {}
      try { props.selectable = shape.isSelectionEnabled(); } catch(e) {}
      try {
        var all = api.getAllShapes();
        for (var i = 0; i < all.length; i++) { if (all[i].id === eid) { props.name = all[i].name; break; } }
      } catch(e) {}
      return props;
    })()
  `);
  if (result?.error) throw new Error(result.error);
  return { success: true, ...result };
}

export async function removeOne({ entity_id }) {
  const apiPath = await _getChartApi();
  const result = await _evaluate(`
    (function() {
      var api = ${apiPath};
      var eid = ${safeString(entity_id)};
      var before = api.getAllShapes();
      var found = false;
      for (var i = 0; i < before.length; i++) { if (before[i].id === eid) { found = true; break; } }
      if (!found) return { removed: false, error: 'Shape not found: ' + eid, available: before.map(function(s) { return s.id; }) };
      api.removeEntity(eid);
      var after = api.getAllShapes();
      var stillExists = false;
      for (var j = 0; j < after.length; j++) { if (after[j].id === eid) { stillExists = true; break; } }
      return { removed: !stillExists, entity_id: eid, remaining_shapes: after.length };
    })()
  `);
  if (result?.error) throw new Error(result.error);
  return { success: true, entity_id: result?.entity_id, removed: result?.removed, remaining_shapes: result?.remaining_shapes };
}

export async function clearAll() {
  const apiPath = await _getChartApi();
  await _evaluate(`${apiPath}.removeAllShapes()`);
  return { success: true, action: 'all_shapes_removed' };
}

/**
 * Batched draw: take an array of shape specs and create them all inside a
 * single page-side loop, sent in ONE CDP evaluate() call.
 *
 * Each spec: { shape, point: {time, price}, point2?: {time, price}, overrides?, text? }
 *
 * No 200ms sleep, no before/after getAllShapes() — fire-and-forget. Returns
 * a summary of how many were drawn vs requested.
 */
export async function drawShapesBatch(specs) {
  if (!Array.isArray(specs) || specs.length === 0) {
    return { success: true, drawn: 0, total: 0 };
  }
  const apiPath = await _getChartApi();

  // Serialize each spec as a small JS literal. Times/prices are inlined as
  // numeric literals (no JSON parsing inside the page), overrides/text are
  // JSON-stringified.
  const items = specs.map(s => {
    const o = s.overrides ? (typeof s.overrides === 'string' ? s.overrides : JSON.stringify(s.overrides)) : '{}';
    const t = s.text ? JSON.stringify(s.text) : '""';
    if (s.point2) {
      const p1t = requireFinite(s.point.time,  'point.time');
      const p1p = requireFinite(s.point.price, 'point.price');
      const p2t = requireFinite(s.point2.time, 'point2.time');
      const p2p = requireFinite(s.point2.price,'point2.price');
      return `{k:1,a:${p1t},b:${p1p},c:${p2t},d:${p2p},s:${safeString(s.shape)},o:${o},x:${t}}`;
    } else {
      const p1t = requireFinite(s.point.time,  'point.time');
      const p1p = requireFinite(s.point.price, 'point.price');
      return `{k:0,a:${p1t},b:${p1p},s:${safeString(s.shape)},o:${o},x:${t}}`;
    }
  }).join(',');

  const script = `
    (function() {
      var api = ${apiPath};
      var defs = [${items}];
      var drawn = 0, errors = [];
      for (var i = 0; i < defs.length; i++) {
        var d = defs[i];
        try {
          if (d.k === 1) {
            api.createMultipointShape(
              [{ time: d.a, price: d.b }, { time: d.c, price: d.d }],
              { shape: d.s, overrides: d.o, text: d.x }
            );
          } else {
            api.createShape(
              { time: d.a, price: d.b },
              { shape: d.s, overrides: d.o, text: d.x }
            );
          }
          drawn++;
        } catch(e) {
          if (errors.length < 5) errors.push({ i: i, msg: String(e && e.message || e) });
        }
      }
      return { drawn: drawn, total: defs.length, errors: errors };
    })()
  `;

  const result = await _evaluate(script);
  return { success: true, ...(result || {}) };
}
