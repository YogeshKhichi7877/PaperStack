// Display only verified top-left coordinates in the same unrotated page space.
// Never infer a box from question text, page numbers or neighbouring blocks.
export function sourceRegions(regions, page, geometry) {
  const current = (Array.isArray(regions) ? regions : []).filter(region => region?.physicalPage === page);
  const boxes = [];
  for (const region of current) {
    if (!geometry || geometry.rotation !== 0 || geometry.cropped || region.coordinateOrigin !== 'TOPLEFT') continue;
    const { pageWidth: width, pageHeight: height, bbox } = region;
    if (![width, height].every(value => Number.isFinite(value) && value > 0) ||
      Math.abs(width - geometry.width) > 1 || Math.abs(height - geometry.height) > 1 ||
      !Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) continue;
    const [left, top, right, bottom] = bbox;
    if (left < 0 || top < 0 || right > width || bottom > height || right <= left || bottom <= top) continue;
    boxes.push({ left: `${left / width * 100}%`, top: `${top / height * 100}%`,
      width: `${(right - left) / width * 100}%`, height: `${(bottom - top) / height * 100}%` });
  }
  return { boxes, unresolved: current.length - boxes.length };
}
