function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    if (character === "&") return "&amp;";
    if (character === "<") return "&lt;";
    if (character === ">") return "&gt;";
    if (character === '"') return "&quot;";
    return "&#39;";
  });
}

function paragraph(line: string) {
  const match = line.match(/https?:\/\/\S+/);
  if (!match || match.index == null) return `<p>${escapeHtml(line)}</p>`;
  const url = match[0];
  const href = escapeHtml(url);
  const before = escapeHtml(line.slice(0, match.index));
  const after = escapeHtml(line.slice(match.index + url.length));
  return `<p>${before}<a href="${href}">${href}</a>${after}</p>`;
}

export function htmlForText(text: string) {
  const paragraphs = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map(paragraph)
    .join("");
  return `<!DOCTYPE html><html><body>${paragraphs}</body></html>`;
}
