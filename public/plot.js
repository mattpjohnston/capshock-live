{
  const plot = document.querySelector(".plot");
  if (plot) {
    const date = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    });
    let selected;
    const readout = (row) => {
      const tip = plot.querySelector("output");
      const line = plot.querySelector(".crosshair");
      const slot = row?.dataset.slot;
      const mark = slot === undefined ? null : plot.querySelector(`.sample[data-slot="${slot}"]`);
      const stamp = row?.querySelector("time");
      plot.querySelector(".sample.active")?.classList.remove("active");
      tip.hidden = line.hidden = !mark;
      selected = stamp?.dateTime;
      if (!mark || !stamp) return;
      mark.classList.add("active");
      tip.classList.toggle("lower", parseFloat(mark.getAttribute("y")) < 60);
      const when = document.createElement("time");
      when.dateTime = stamp.dateTime;
      when.title = stamp.dateTime;
      when.textContent = date.format(Date.parse(when.dateTime)).replace(",", "") + " UTC";
      const values = document.createElement("span");
      for (const [value, unit] of [
        [row.dataset.pence, "p/kWh"],
        [row.dataset.gbp, "£/MWh"],
      ]) {
        const reading = document.createElement("data");
        const suffix = document.createElement("small");
        suffix.textContent = unit;
        reading.append(value + " ", suffix);
        values.append(reading);
      }
      tip.replaceChildren(when, values);
      const width = plot.clientWidth;
      const x = (Number(slot) * width) / Number(plot.dataset.periods);
      const edge = Math.min(width / 2, tip.offsetWidth / 2);
      tip.style.left = Math.max(edge, Math.min(width - edge, x)) + "px";
      line.style.left = mark.getAttribute("x");
    };
    const rows = () => [...plot.closest(".prices").querySelectorAll("#settlements tr[data-slot]")];
    const inspect = (event) => {
      const { left, width } = plot.getBoundingClientRect();
      const slot = Math.max(
        0,
        Math.min(
          Number(plot.dataset.periods) - 1,
          Math.round(((event.clientX - left) * Number(plot.dataset.periods)) / width),
        ),
      );
      const row = document.querySelector(`#settlements tr[data-slot="${slot}"]`);
      if (row?.querySelector("time")?.dateTime !== selected) readout(row);
    };
    plot.addEventListener("pointermove", (event) => {
      if (event.pointerType === "mouse" || event.buttons) inspect(event);
    });
    plot.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse" && document.activeElement !== plot) readout();
    });
    plot.addEventListener("pointercancel", () => readout());
    plot.addEventListener("pointerup", (event) => {
      if (event.pointerType !== "mouse") inspect(event);
    });
    plot.addEventListener("focus", () => {
      if (selected === undefined) readout(rows()[0]);
    });
    plot.addEventListener("blur", () => readout());
    plot.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const list = rows();
      const i = list.findIndex((row) => row.querySelector("time").dateTime === selected);
      const next =
        event.key === "Home"
          ? list.length - 1
          : event.key === "End" || i < 0
            ? 0
            : Math.max(0, Math.min(list.length - 1, i + (event.key === "ArrowLeft" ? 1 : -1)));
      readout(list[next]);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && selected !== undefined) readout();
    });
    document.addEventListener("pointerdown", (event) => {
      if (!plot.contains(event.target) && selected !== undefined) readout();
    });
    const retainSelection = () => {
      if (selected !== undefined) readout(rows().find((row) => row.querySelector("time").dateTime === selected));
    };
    new MutationObserver(retainSelection).observe(plot, { childList: true });
    window.addEventListener("resize", retainSelection);
  }
}
