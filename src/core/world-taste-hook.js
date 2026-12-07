// world-taste hook (MIT, github.com/StarKnightt/world-taste): lets world-check take the same shots every run
// and lets ?cam=name open the page on that shot.
export function installWorldTaste({ camera, cameras, setView, setTimeScale, beforeShot, ready } = {}) {
  if (!cameras || (!camera && !setView)) throw new Error('installWorldTaste needs { cameras } and { camera } or { setView }');
  const place = setView ?? ((c) => {
    camera.position.set(...c.position);
    camera.lookAt(...c.target);
    if (c.fov) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
  });
  window.__worldTaste = {
    ready: ready ?? new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    cameras: Object.keys(cameras),
    setCamera(name) {
      const c = cameras[name];
      if (!c) return;
      beforeShot?.(name);
      return place(c, name);
    },
    setTimeScale: setTimeScale || undefined,
  };
  const start = new URLSearchParams(location.search).get('cam');
  if (start && cameras[start]) window.__worldTaste.setCamera(start);
}
