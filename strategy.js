// The portfolio rules, as a state machine over the S&P 500's daily closes.
//
//   Out:  3 closes in a row below the 200-day average  -> sell all the stocks.
//   Back: 3 closes in a row above it                    -> buy a third,
//         10 closes in a row above it                   -> a second third,
//         the 50-day average above the 200-day          -> the last third
//         (on a close above the line).
//   3 closes below at any point on the way back sells what was bought.
//
// Re-entry mirrors the exit: the old rule bought the first third on the first
// close above, so a single day's bounce could undo three days' patience, and it
// never said what to do if the market fell back mid-way.
//
// Only closes count. The page used to count the days it was *opened* while the
// live price was below the line — days it was not opened were never counted,
// and an intraday dip that closed above counted all the same.
//
// A classic script: index.html loads it as is, and the tests through vm.
(function (root) {
  function average(values, end, length) {
    if (end + 1 < length) return null;
    let sum = 0;
    for (let k = end - length + 1; k <= end; k++) sum += values[k];
    return sum / length;
  }

  // closes: official daily closes, oldest first; stamps: matching unix seconds.
  // Starts from fully invested; with a few years of history the start washes out.
  function strategyState(closes, stamps) {
    let held = 3;                 // thirds of the stock allocation held
    let below = 0, above = 0;     // consecutive closes on each side of the line
    const events = [];
    let last = -1;
    for (let i = 0; i < closes.length; i++) {
      const s200 = average(closes, i, 200);
      if (s200 == null) continue;
      const s50 = average(closes, i, 50);
      last = i;
      if (closes[i] < s200) { below++; above = 0; } else { above++; below = 0; }
      if (held > 0 && below >= 3) {
        events.push({ i, date: stamps[i], type: 'exit', from: held });   // from: thirds sold
        held = 0;
        continue;
      }
      // Several steps can land on the same day: after a short dip the 50-day
      // average may never have left the 200-day, so the tenth close above
      // brings the last third back with the second.
      if (held === 0 && above >= 3) { held = 1; events.push({ i, date: stamps[i], type: 'buy1' }); }
      if (held === 1 && above >= 10) { held = 2; events.push({ i, date: stamps[i], type: 'buy2' }); }
      if (held === 2 && above >= 1 && s50 > s200) { held = 3; events.push({ i, date: stamps[i], type: 'buy3' }); }
    }
    if (last < 0) return null;
    const sma200 = average(closes, last, 200), sma50 = average(closes, last, 50);
    const today = events.filter(e => e.i === last).map(e => e.type);
    // The last few closes against the line, newest first: which days counted,
    // and by how much — a close four points under the line still counts.
    const recent = [];
    for (let k = last; k >= 0 && recent.length < 5; k--) {
      const a = average(closes, k, 200);
      if (a == null) break;
      recent.push({ date: stamps[k], close: closes[k], sma200: a, gapPct: (closes[k] / a - 1) * 100 });
    }
    return {
      held, below, above,
      index: last,                             // the close the state stands at
      close: closes[last], date: stamps[last],
      sma200, sma50,
      gapPct: (closes[last] / sma200 - 1) * 100,
      golden: sma50 > sma200,
      goldenGapPct: (sma50 / sma200 - 1) * 100,
      today,                                   // events on the last close: 'exit', 'buy1'…
      recent,
      lastExit: events.filter(e => e.type === 'exit').pop() || null,
      events,
    };
  }

  // FRED posts a day's close the next morning, and the page adds today's price
  // after the last close it has. In between, yesterday is simply missing: the
  // day before it and today would count as consecutive. A quote carries
  // yesterday's close, so it fills that one day. quote: { day: today's date in
  // New York (YYYY-MM-DD), prevLevel: yesterday's close as an index level }.
  // Only a gap of exactly one weekday is filled; a wider one is left alone
  // rather than guessed. Returns the dates added.
  function fillMissingClose(closes, stamps, quote) {
    if (!quote || !quote.day || !(quote.prevLevel > 0) || !stamps.length) return [];
    const last = new Date(stamps[stamps.length - 1] * 1000);
    const between = [];
    for (let d = new Date(last); ; ) {
      d.setUTCDate(d.getUTCDate() + 1);
      const iso = d.toISOString().slice(0, 10);
      if (iso >= quote.day) break;
      if (d.getUTCDay() % 6) between.push(iso);
    }
    if (between.length !== 1) return [];
    // After a holiday the quote's previous close is the last close we already
    // have; it scales back to the same level, to within the ratio's drift.
    if (Math.abs(quote.prevLevel / closes[closes.length - 1] - 1) < 0.0001) return [];
    closes.push(quote.prevLevel);
    stamps.push(Date.parse(between[0] + 'T00:00:00Z') / 1000);
    return between;
  }

  root.strategyState = strategyState;
  root.fillMissingClose = fillMissingClose;
})(typeof window !== 'undefined' ? window : globalThis);
