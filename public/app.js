const select = (selector) => document.querySelector(selector);
function measurement(value, unit) {
  const reading = document.createElement("data");
  const suffix = document.createElement("small");
  suffix.textContent = unit;
  reading.append(String(value), suffix);
  return reading;
}
const statusNode = () => select("#status");
let lastCheck = Date.now();
let updating = false;
async function refresh() {
  if (updating || document.hidden) return;
  updating = true;
  try {
    const response = await fetch(location.pathname, { cache: "no-store", signal: AbortSignal.timeout(9000) });
    if (!response.ok) throw Error();
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    if (!doc.querySelector("#status")) throw Error();
    select("main").className = doc.querySelector("main").className;
    for (const id of ["quote", "mix", "carbon", "count", "latest", "records", "settlements"]) {
      document.getElementById(id).replaceWith(doc.getElementById(id));
    }
    select(".graph").replaceChildren(doc.querySelector(".plot"));
    select("#offline").textContent = "";
    lastCheck = Date.now();
  } catch {
    statusNode().className = "delayed";
    select("#status strong").textContent = "Stale";
    select("#offline").textContent = "Refresh failed. Showing the last snapshot. We'll try again in a minute.";
  } finally {
    updating = false;
  }
}
setInterval(() => void refresh(), 60000);
document.addEventListener("visibilitychange", () => {
  if (Date.now() - lastCheck >= 60000) void refresh();
});
window.addEventListener("online", () => void refresh());
document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.open === "exports") {
    const frame = select("#frame");
    frame.value = frame.defaultValue.replace("https://capshock.live", location.origin);
  }
  if (button.dataset.open) {
    if (button.dataset.open === "share") {
      select("#share [role=status]").textContent = "";
      select("#share img").src = "/api/card.svg?at=" + encodeURIComponent(statusNode().dataset.at);
    }
    document.getElementById(button.dataset.open).showModal();
  }
  if (button.matches(".close")) button.closest("dialog").close();
  if (button.dataset.view)
    for (const control of document.querySelectorAll("[data-view]"))
      control.setAttribute("aria-pressed", String(control === button));
});

select(".graph").addEventListener("pointermove", (event) => {
  const plot = select(".plot");
  const box = plot.getBoundingClientRect();
  const slot = Math.round(((event.clientX - box.left) * 48) / box.width);
  const row = [...select(".table tbody").rows].find((r) => {
    const [h, m] = r.cells[0].textContent.split(":").map(Number);
    return slot === h * 2 + m / 30;
  });
  const out = plot.querySelector("output");
  out.hidden = !row;
  if (row) {
    const when = document.createElement("time");
    when.textContent = row.cells[0].textContent + " UTC";
    out.replaceChildren(when, measurement(row.cells[2].textContent, " p/kWh"));
    out.style.left = Math.max(29, Math.min(71, (slot * 100) / 48)) + "%";
  }
});
select(".graph").addEventListener("pointerleave", () => {
  select(".plot output").hidden = true;
});

async function request(path, body, signal) {
  const deadline = AbortSignal.timeout(12000);
  const res = await fetch("/api/" + path, {
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => {
    throw new Error("Service unavailable. Try again later.");
  });
  if (!res.ok) throw new Error(data.error);
  return data;
}
function message(err) {
  return err instanceof TypeError || err.name === "TimeoutError" ? "Connection failed. Try again." : err.message;
}
const lookup = select("#lookup");
let pendingLookup;
let lookupTimer;
lookup?.addEventListener("input", () => {
  clearTimeout(lookupTimer);
  pendingLookup?.abort();
  select("#local").replaceChildren();
  const code = lookup.elements.postcode.value.trim().toUpperCase();
  if (/^[A-Z]{1,2}\d[\dA-Z]?$/.test(code)) {
    lookupTimer = setTimeout(() => void showArea(false), 450);
  }
});
lookup?.addEventListener("submit", (event) => {
  event.preventDefault();
  clearTimeout(lookupTimer);
  void showArea(true);
});
async function showArea(submitted) {
  pendingLookup?.abort();
  pendingLookup = new AbortController();
  const { signal } = pendingLookup;
  const out = select("#local");
  const code = lookup.elements.postcode.value.trim().toUpperCase();
  out.textContent = "Looking up " + code + "…";
  try {
    const data = await request("regional?postcode=" + encodeURIComponent(code), undefined, signal);
    if (signal.aborted) return;
    const title = document.createElement("strong");
    title.textContent = code + " " + data.name;
    const forecast = document.createElement("span");
    forecast.append(measurement(data.forecast, " gCO₂/kWh"), " forecast");
    const source = document.createElement("div");
    source.className = "source";
    const when = document.createElement("time");
    when.dateTime = data.time;
    when.textContent = data.time.slice(0, 10) + " " + data.time.slice(11, 16) + " UTC";
    source.append("NESO Carbon Intensity", when);
    const fuels = document.createElement("ul");
    for (const part of data.mix.filter((m) => m.percent > 0).toSorted((a, b) => b.percent - a.percent)) {
      const item = document.createElement("li");
      item.append(part.fuel, measurement(part.percent, "%"));
      fuels.append(item);
    }
    out.replaceChildren(title, document.createTextNode(data.dno), forecast, source, fuels);
  } catch (err) {
    if (signal.aborted) return;
    out.textContent = message(err);
  }
  if (submitted && matchMedia("(max-width:680px)").matches) {
    lookup.elements.postcode.blur();
    select(".region").scrollIntoView({ block: "center" });
  }
}
select("#signup")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button");
  if (button.disabled) return;
  button.disabled = true;
  form.elements.email.readOnly = true;
  const out = form.querySelector("[role=status]");
  out.textContent = "Saving…";
  try {
    await request("alerts", { email: form.elements.email.value });
    out.textContent = "You're on the list. We'll email you when alerts launch.";
    form.reset();
  } catch (err) {
    out.textContent = message(err);
  } finally {
    button.disabled = false;
    form.elements.email.readOnly = false;
  }
});
const plans = document.querySelectorAll("[data-plan]");
for (const button of plans) button.addEventListener("click", () => void checkout(button));
async function checkout(button) {
  for (const plan of plans) plan.disabled = true;
  const out = select("#checkout");
  out.textContent = "Opening test checkout…";
  try {
    const { url } = await request("checkout", { plan: button.dataset.plan });
    location.assign(url);
  } catch (err) {
    out.textContent = message(err);
  } finally {
    for (const plan of plans) plan.disabled = false;
  }
}
async function png() {
  const img = select("#share img");
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 675;
  canvas.getContext("2d").drawImage(img, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error()))));
}
select("#copy")?.addEventListener("click", async () => {
  const out = select("#share [role=status]");
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]);
    out.textContent = "Copied the PNG to your clipboard.";
  } catch {
    out.textContent = "Clipboard unavailable. Download the SVG instead.";
  }
});
select("#png")?.addEventListener("click", async () => {
  try {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await png());
    link.download = "capshock.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  } catch {
    select("#share [role=status]").textContent = "PNG unavailable. Download the SVG instead.";
  }
});
