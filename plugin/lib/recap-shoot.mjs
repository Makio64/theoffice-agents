// Runs in the page lib/recap-camera.mjs opens in a browser nobody sees: films a year, or one of its cards, as the recap's
// own Share key does (lib/recap-film.mjs), and hands the film back to the address it was opened from, or why there is none.
import { cardFilm, deckOf } from './recap-deck.mjs'
import { FILM, film, filming, soundOf } from './recap-film.mjs'
import { dress } from './recap-set.mjs'
import { PICTURE, unnamed } from './recap-share.mjs'
import { YEAR, yearFilm } from './recap-year.mjs'

async function shoot() {
  const [{ data, kit, atlas, what, named, over }, camera] = await Promise.all([fetch('job.json').then((r) => r.json()), filming(PICTURE.w * FILM.scale, PICTURE.h * FILM.scale)])
  if (!camera) throw new Error('no camera')
  dress(atlas)
  const year = what === 'year', made = year ? yearFilm(named ? data : unnamed(data), kit, { over }) : cardFilm(deckOf(data, kit, { named }), what)
  const sound = year ? await fetch('score.aac').then(async (r) => (r.ok ? soundOf(new Uint8Array(await r.arrayBuffer())) : null)).catch(() => null) : null
  const plain = document.createElement('canvas'), big = document.createElement('canvas'), from = plain.getContext('2d'), to = big.getContext('2d')
  plain.width = PICTURE.w; plain.height = PICTURE.h
  big.width = PICTURE.w * FILM.scale; big.height = PICTURE.h * FILM.scale
  to.imageSmoothingEnabled = false
  // the picture a feed shows before it plays comes first: a year's whole title, a card as it ends
  const first = year ? YEAR.title : null
  const reel = await film(camera, (n) => {
    const { px } = made.at(n ? n / FILM.fps : first)
    from.putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.length * 4), PICTURE.w, PICTURE.h), 0, 0)
    to.drawImage(plain, 0, 0, big.width, big.height)
    return big
  }, year ? { seconds: made.seconds, sound } : {})
  await fetch('film.mp4', { method: 'PUT', body: reel })
}
shoot().catch((error) => fetch('sorry', { method: 'PUT', body: String(error?.message ?? error).slice(0, 200) }))
