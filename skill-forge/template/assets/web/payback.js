const COST = 420,
  FIXED = 14.5,
  PER_CUP = 14,
  DAYS = 30,
  SPAN = 36;
const get = id => document.getElementById(id);
const x = month => 90 + (month / SPAN) * 1080;
const y = money => 280 - (money / COST) * 230;

function draw() {
  const cups = Number(get("cups").value),
    monthly = (cups * PER_CUP * DAYS) / 10000 - FIXED,
    months = COST / monthly;
  const end = Math.min(SPAN, (COST * 2) / monthly);
  get("line").setAttribute("d", `M${x(0)},${y(-COST)}L${x(end)},${y(monthly * end - COST)}`);
  for (const id of ["dot", "ring"]) {
    get(id).setAttribute("cx", x(months));
    get(id).setAttribute("cy", y(0));
  }
  get("months").textContent = Math.round(months);
  get("sold").textContent = cups;
}

get("cups").addEventListener("input", draw);
draw();
