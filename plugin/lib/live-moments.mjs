// Shared by Live, voxel and the tablet. Keys are local signatures of events,
// never names or raw session IDs. These two functions also ship as ES5 source.
export function momentSchedule() {
  var starts = new Map(), progress = new Map(), next = 0
  function keep(map, k, value) {
    map.set(k, value)
    if (map.size > 192) map.delete(map.keys().next().value)
  }
  return function (keys, helpers, now) {
    keys.forEach(function (key) {
      if (key === 'cat' || starts.has(key)) return
      var step = /^huddle-(\w+)-(\d+)$/.exec(key)
      if (step) {
        if ((progress.get(step[1]) || 0) >= Number(step[2])) return
        keep(progress, step[1], Number(step[2]))
      }
      // Stagger the greetings without building up a backlog during a burst.
      var start = Math.min(now + 7, Math.max(now + .35, next))
      keep(starts, key, start)
      next = start + 2.4
    })
    helpers.forEach(function (id) {
      if (!starts.has('handoff-' + id)) keep(starts, 'handoff-' + id, -Infinity)
    })
    if (keys.has('cat') && (!starts.has('cat') || now >= starts.get('cat') + 72)) {
      keep(starts, 'cat', Math.max(now + 2, next))
    }
    return starts
  }
}

function liveMoments(schedule) {
  var catTimer
  function hidden() { return typeof document !== 'undefined' && document.hidden }
  function play(list, delay) {
    if (hidden()) return
    list.forEach(function (a) {
      var at = delay + Number(a.getAttribute('data-lag'))
      if (at + parseFloat(a.getAttribute('dur')) <= 0) return
      // Only the unfinished part plays when the drawing changes mid-gesture.
      try { if (a.beginElementAt) a.beginElementAt(at) } catch (e) { /* static SVG host */ }
    })
  }
  return function (stage) {
    clearTimeout(catTimer)
    if (!stage.querySelectorAll) return
    var svg = stage.querySelector('svg')
    if (!svg) return
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (svg.pauseAnimations) svg.pauseAnimations()
      return
    }
    if (hidden()) return
    var cues = new Map(), keys = new Set(), helpers = [], now = Date.now() / 1000
    Array.prototype.forEach.call(stage.querySelectorAll('[data-cue]'), function (a) {
      var key = a.getAttribute('data-cue')
      keys.add(key)
      if (!cues.has(key)) cues.set(key, [])
      cues.get(key).push(a)
    })
    Array.prototype.forEach.call(stage.querySelectorAll('[data-helpers]'), function (g) {
      helpers = helpers.concat(g.getAttribute('data-helpers').split(' '))
    })
    var starts = schedule(keys, helpers, now)
    cues.forEach(function (list, key) {
      if (starts.has(key)) play(list, starts.get(key) - now)
    })
    // A return visit needs an occupied screen. Retire the timer as soon
    // as the room leaves the page, including a tab switch.
    if (!keys.has('cat')) return
    catTimer = setTimeout(function visit() {
      if (stage.querySelector('svg') !== svg) return
      if (hidden()) { catTimer = setTimeout(visit, 72000); return }
      var t = Date.now() / 1000
      var start = schedule(new Set(['cat']), [], t).get('cat')
      play(cues.get('cat'), start - t)
      catTimer = setTimeout(visit, Math.ceil((start + 72 - t) * 1000))
    }, Math.ceil((starts.get('cat') + 72 - now) * 1000))
  }
}

export const momentScript = `(${liveMoments.toString()})((${momentSchedule.toString()})())`
