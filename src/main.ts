// Entry point. The playable game by default; ?dev=1 opens the M2 dev preview
// (which shows the stored recipes, a spoiler kept out of the game).
const params = new URLSearchParams(location.search);
if (params.get('dev') === '1') {
  await import('./dev/preview');
} else {
  await import('./ui/game');
}
export {};
