const LASTS = 1200;

function roll(number) {
  const end = number.textContent,
    target = parseFloat(end),
    started = performance.now();
  requestAnimationFrame(function draw(now) {
    const part = Math.min(1, (now - started) / LASTS);
    number.textContent =
      part < 1 ? end.replace(/[\d.]+/, Math.round(target * (1 - (1 - part) ** 3))) : end;
    if (part < 1) requestAnimationFrame(draw);
  });
}

for (const id of ["k1-fig", "k2-fig", "k3-fig"]) {
  page.when(id, () => {
    if (!page.calm) page.runs(id).forEach(roll);
  });
}
