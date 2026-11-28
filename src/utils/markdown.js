function estimateReadTime(markdownText = "") {
  const plain = String(markdownText)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~`-]/g, " ")
    .trim();

  if (!plain) return "1 分钟";

  const cjkMatches = plain.match(/[\u4e00-\u9fff]/g) || [];
  const nonCjkWords = plain
    .replace(/[\u4e00-\u9fff]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  const totalUnits = cjkMatches.length + nonCjkWords * 2;
  const minutes = Math.max(1, Math.round(totalUnits / 360));
  return `${minutes} 分钟`;
}

function slugify(input = "") {
  const cleaned = String(input)
    .toLowerCase()
    .trim()
    .replace(/[^\w\u4e00-\u9fff-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || `post-${Date.now()}`;
}

function splitFeaturedTitle(title = "", explicit = null) {
  if (Array.isArray(explicit) && explicit.length >= 2 && explicit[0] && explicit[1]) {
    return [String(explicit[0]), String(explicit[1])];
  }
  const str = String(title).trim();
  const commaIdx = str.search(/[，,：:]/);
  if (commaIdx > 0 && commaIdx < str.length - 1) {
    return [str.slice(0, commaIdx + 1), str.slice(commaIdx + 1).trim()];
  }
  if (str.length > 10) {
    const mid = Math.ceil(str.length / 2);
    return [str.slice(0, mid), str.slice(mid)];
  }
  return [str, ""];
}

module.exports = {
  estimateReadTime,
  slugify,
  splitFeaturedTitle,
};
