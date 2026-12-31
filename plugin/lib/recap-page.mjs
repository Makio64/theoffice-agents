// The Agent Recap's button in the dashboard page: the few lines of script that fetch its player (lib/recap-player.mjs) the
// first time it is wanted, from this same server. Only the agents' names and the departments' words travel with the page.
// A year's data arrives after the user asks for it.
import { CAST } from './cast.mjs'
import { DEPARTMENT_WORK } from './model.mjs'
import { recapTracks as tracksOf } from './recap-tracks.mjs'

const KIT = { names: Object.fromEntries(Object.entries(CAST).map(([id, { name }]) => [id, name])), work: DEPARTMENT_WORK }

/** The year's cards as the page tells them (lib/recap-tracks.mjs), in the office's own names. */
export const recapTracks = (data, kit = KIT) => tracksOf(data, kit)

/** The year a recap opens on, for a day as YYYY-MM-DD: the one just over until January is. */
export const recapYear = (day) => Number(day.slice(0, 4)) - (day.slice(5, 7) === '01' ? 1 : 0)

/** The page's `openRecap(fetchYear, currentYear, first)`. */
export function recapScript() {
  const safeKit = JSON.stringify(KIT).replace(/[<>&\u2028\u2029]/g, (c) => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029' })[c])
  return `const openRecap = (${recapButton.toString()})(${safeKit});`
}

// Serialized into the dashboard, so it stands alone. The player and the office's sprites are fetched as the pointer nears
// the button, so the click opens on a lit street.
function recapButton(kit) {
  let player = null
  const load = () => (player ??= import('/lib/recap-player.mjs').catch((error) => { player = null; throw error }))
  const ahead = () => { load().then((m) => m.warm()).catch(() => {}) }
  for (const event of ['pointerenter', 'focus']) document.getElementById('recap')?.addEventListener(event, ahead, { once: true })
  return (fetchYear, currentYear, first) => load().then((m) => m.openRecap(kit, fetchYear, currentYear, { first })).catch(() => {
    if (document.getElementById('office-recap')?.open) return
    const dialog = document.createElement('dialog'), close = document.createElement('button')
    dialog.id = 'office-recap'
    dialog.textContent = 'Could not open the recap from the local office. '
    close.textContent = 'Close'
    close.addEventListener('click', () => dialog.close())
    dialog.addEventListener('close', () => dialog.remove())
    dialog.append(close)
    document.body.append(dialog)
    dialog.showModal()
  })
}
