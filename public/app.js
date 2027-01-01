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
    const response = await fetch(location.pathname + location.search, {
      cache: "no-store",
      signal: AbortSignal.timeout(9000),
    });
    if (!response.ok) throw Error();
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    if (!doc.querySelector("#status")) throw Error();
    for (const id of [
      "quote",
      "mix",
      "bottlenecks",
      "farms",
      "log-summary",
      "log-end",
      "records",
      "settlements",
      "coverage",
      "row-count",
      "negative",
    ]) {
      document.getElementById(id).replaceWith(doc.getElementById(id));
    }
    const plot = select(".plot");
    const nextPlot = doc.querySelector(".plot");
    for (const name of ["aria-label", "tabindex", "data-periods"]) {
      if (nextPlot.hasAttribute(name)) plot.setAttribute(name, nextPlot.getAttribute(name));
      else plot.removeAttribute(name);
    }
    plot.replaceChildren(...nextPlot.childNodes);
    select("#offline").textContent = "";
    const alarm = select("#alarm");
    if (alarm) {
      select("#headline").replaceWith(doc.getElementById("headline"));
      const next = doc.querySelector("#alarm");
      alarm.dataset.price = next.dataset.price;
      alarm.dataset.below = next.dataset.below;
      checkPrice();
    }
    lastCheck = Date.now();
  } catch {
    if (select("#alarm")) select("#alarm").textContent = "";
    const freshness = select("#headline span");
    if (freshness) freshness.textContent = "last recorded";
    statusNode().className = "delayed";
    select("#status strong").textContent = "Stale";
    for (const stamp of document.querySelectorAll("time[data-age]")) stamp.textContent = stamp.title;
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
    select("#copied").textContent = "";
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

select("#copy-code")?.addEventListener("click", async () => {
  const frame = select("#frame");
  const status = select("#copied");
  try {
    await navigator.clipboard.writeText(frame.value);
    status.textContent = "Embed code copied.";
  } catch {
    frame.select();
    status.textContent = "Clipboard unavailable. Copy the selected code.";
  }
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
const postcode = select("#postcode");
const district = () => new RegExp(postcode.pattern).exec(postcode.value.trim())?.[1]?.toUpperCase();
let pendingLookup;
let lookupTimer;
function validateField(input, hint, target) {
  if (!input) return;
  input.addEventListener("invalid", (event) => {
    event.preventDefault();
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", target.id);
    target.textContent = hint;
    input.focus();
  });
  input.addEventListener("input", () => {
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
    target.replaceChildren();
  });
}
validateField(postcode, "Enter a postcode such as SW1A or SW1A 1AA.", select("#local"));
validateField(
  select("#signup input"),
  "Use a valid email address with up to 64 characters before @ and 254 in total.",
  select("#signup-status"),
);
lookup?.addEventListener("input", () => {
  clearTimeout(lookupTimer);
  pendingLookup?.abort();
  select("#spread").hidden = false;
  if (district()) lookupTimer = setTimeout(() => void showArea(false), 450);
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
  const code = district();
  if (!code) return;
  if (submitted) postcode.value = code;
  out.textContent = "Looking up " + code + "…";
  try {
    const data = await request("regional?postcode=" + encodeURIComponent(code), undefined, signal);
    if (signal.aborted) return;
    const title = document.createElement("strong");
    title.textContent = code + " " + data.name;
    const cap = data.cap;
    const source = document.createElement("a");
    source.href = cap.sourceUrl;
    source.textContent = cap.source;
    const rates = document.createElement("dl");
    rates.className = "readings";
    function rate(label, value, unit) {
      const term = document.createElement("dt");
      term.textContent = label;
      const detail = document.createElement("dd");
      detail.append(measurement(value, unit));
      const row = document.createElement("div");
      row.append(term, detail);
      rates.append(row);
    }
    rate("Electricity", cap.electricityUnitPence.toFixed(2), " p/kWh");
    rate("Electricity standing charge", cap.electricityStandingPence.toFixed(2), " p/day");
    rate("Gas", cap.gasUnitPence.toFixed(2), " p/kWh");
    rate("Gas standing charge", cap.gasStandingPence.toFixed(2), " p/day");
    rate("Typical gas and electricity bill", "£" + cap.annualPounds.toLocaleString("en-GB"), "/yr");
    rate("Change since Oct 2026", "+£" + cap.annualDeltaPounds, "/yr");
    const operator = document.createElement("span");
    operator.textContent =
      data.dno.replace(/^UKPN /, "UK Power Networks ") + (cap.estimated ? " (postcode estimate)" : "");
    const heading = document.createElement("h3");
    heading.textContent = "January to March 2027, Direct Debit";
    select("#spread").hidden = true;
    const guide = document.createElement("a");
    guide.href = cap.path;
    guide.textContent = "See the " + data.name + " price cap";
    out.replaceChildren(title, operator, heading, source, rates, guide);
    if (!data.time || data.forecast === null) {
      const note = document.createElement("p");
      note.textContent = "NESO forecast unavailable. A postcode can cross network boundaries.";
      out.append(note);
    } else {
      const forecast = document.createElement("h3");
      forecast.append("Grid forecast ", measurement(data.forecast, " gCO₂/kWh"));
      const provider = document.createElement("div");
      provider.className = "source";
      const when = document.createElement("time");
      when.dateTime = data.time;
      when.title = new Date(data.time).toUTCString();
      const date =
        data.time.slice(0, 10) === statusNode().dataset.at.slice(0, 10)
          ? ""
          : new Date(data.time).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) + " ";
      when.textContent =
        date +
        data.time.slice(11, 16) +
        "–" +
        new Date(Date.parse(data.time) + 1800000).toISOString().slice(11, 16) +
        " UTC";
      provider.append("NESO, ", when);
      const fuels = document.createElement("ul");
      for (const part of data.mix.filter((m) => m.percent > 0).toSorted((a, b) => b.percent - a.percent)) {
        const item = document.createElement("li");
        item.append(part.fuel, measurement(part.percent, "%"));
        fuels.append(item);
      }
      out.append(forecast, provider, fuels);
    }
    for (const text of cap.locationAttributions) {
      const credit = document.createElement("span");
      credit.className = "credit";
      credit.textContent = text;
      out.append(credit);
    }
  } catch (err) {
    if (signal.aborted) return;
    out.textContent = message(err);
  }
  if (submitted) {
    if (matchMedia("(pointer: coarse)").matches) postcode.blur();
    out.scrollIntoView({
      block: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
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
  out.textContent = "Opening checkout…";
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

function checkPrice() {
  const alarm = select("#alarm");
  if (!alarm) return;
  const { price, below } = alarm.dataset;
  if (price && below && Number(price) < Number(below) && !select("#offline").textContent) {
    if (alarm.dataset.shown === below && alarm.hasChildNodes()) return;
    alarm.dataset.shown = below;
    alarm.replaceChildren();
    alarm.append("Price alert. Wholesale is below ", measurement(below, " p/kWh"), ".");
  } else alarm.replaceChildren();
}
checkPrice();

select("#watch")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const out = form.querySelector("[role=status]");
  const controls = form.querySelectorAll("button,input");
  const below = event.submitter?.value === "off" ? null : form.elements.below.valueAsNumber;
  for (const el of controls) el.disabled = true;
  out.textContent = "Saving…";
  try {
    await request("pro/alert", { below });
    select("#alarm").dataset.below = below ?? "";
    checkPrice();
    out.textContent = below === null ? "Alerts are off." : "Alert set below " + below + " p/kWh.";
  } catch (err) {
    out.textContent = message(err);
  } finally {
    for (const el of controls) el.disabled = false;
  }
});

async function confirmCheckout() {
  const status = select("#pro-update");
  if (!status) return;
  const url = new URL(location.href);
  const session = url.searchParams.get("pro_session");
  const cancelled = url.searchParams.get("checkout") === "cancelled";
  if (!session && !cancelled) return;
  url.searchParams.delete("pro_session");
  url.searchParams.delete("checkout");
  history.replaceState(null, "", url);
  if (cancelled) {
    status.textContent = "Checkout cancelled.";
    return;
  }
  async function verify() {
    status.textContent = "Checking Pro access…";
    for (const delay of [0, 1000, 2000, 4000, 8000]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const result = await request("pro/status?session_id=" + encodeURIComponent(session));
        if (result.active) {
          location.replace(url.href);
          return;
        }
      } catch {
        break;
      }
    }
    const retry = document.createElement("button");
    retry.textContent = "Check again";
    retry.addEventListener("click", () => void verify());
    status.replaceChildren("Pro access is unconfirmed. ", retry);
  }
  await verify();
}
void confirmCheckout();
