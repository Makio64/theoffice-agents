// PURE zero-Node client entrypoint for rendering The Office 2D pixel-art straight from
// `theoffice/1` /facts JSON in browsers, WKWebView, The Office Ultra.app, or office-daemon.
// Contains zero node:* imports across its entire transitive module graph.
export { SVG_VIEWS, TIMELAPSE, cropRoom, esc, liveFrameHeight, officeCounts, onBeat, renderLoading, renderSvg, renderTimelapse, roomsOf } from './svg.mjs'
export { renderMenu, menuIconSvg, zoneAt as menuZoneAt } from './svg-menu.mjs'
export { renderPeriod, ledLabel, ledWords, zoneAt as periodZoneAt } from './svg-period.mjs'
export { pageName, pageBack, pageLeap, pageTicks } from './period.mjs'
export { createCanvasRenderer, canvasRendererScript } from './svg-canvas.mjs'
export { DRAW_OP, compileDrawList, encodeDrawOps, parsePathD, parseSvgXml } from './svg-drawlist.mjs'
export { momentSchedule, momentScript } from './live-moments.mjs'
export { conversationStyles, mountConversations } from './conversation-list.mjs'
