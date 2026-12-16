// Throws on failure; the caller decides how to show it. Pass an AbortSignal to
// cancel a download that is no longer wanted (e.g. the user picked another place).
export async function loadESRIASCII(url, { signal } = {}) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} fetching ${url}`);
  }
  const text = await response.text();
  const lines = text.split('\n');

  // Without this, a 404's HTML body parses into a header of all-NaN and
  // renders as garbage geometry instead of surfacing the failure.
  const header = {};
  for (let i = 0; i < 6; i++) {
    const [key, value] = lines[i].trim().split(/\s+/);
    header[key] = parseFloat(value);
  }
  if (!Number.isFinite(header.ncols) || !Number.isFinite(header.nrows)) {
    throw new Error(`${url} is not an ESRI ASCII grid (bad header)`);
  }
  // ESRI ASCII data rows are conventionally written with a leading space, so
  // an untrimmed split yields an empty first token. Trimming handles that
  // without the previous unconditional shift(), which silently dropped the
  // first real column on any file written without the leading space.
  const data = [];
  for (let i = 6; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    data.push(line.split(/\s+/).map(Number));
  }

  if (data.length !== header.nrows) {
    console.warn(
      `${url}: header declares ${header.nrows} rows, parsed ${data.length}`
    );
  }

  return { header, data };
}
