import { sourceRegions } from './documentSourceRegions';
const geometry = { width: 400, height: 500, rotation: 0, cropped: false };
const region = { physicalPage: 2, pageWidth: 400, pageHeight: 500, coordinateOrigin: 'TOPLEFT', bbox: [20, 40, 220, 70] };
test('maps exact source coordinates to responsive percentages on the selected page', () => {
  expect(sourceRegions([region], 2, geometry)).toEqual({ boxes: [{ left: '5%', top: '8%', width: '50%', height: '6%' }], unresolved: 0 });
  expect(sourceRegions([region], 1, geometry).boxes).toHaveLength(0);
});
test('does not invent highlights for unknown, rotated, cropped or incompatible coordinates', () => {
  for (const change of [{ bbox: null }, { bbox: [-1, 0, 10, 10] }, { bbox: [0, 0, 401, 10] }, { bbox: [0, 0, 0, 10] }, { coordinateOrigin: 'BOTTOMLEFT' }, { pageWidth: 600 }]) {
    expect(sourceRegions([{ ...region, ...change }], 2, geometry)).toEqual({ boxes: [], unresolved: 1 });
  }
  for (const change of [{ rotation: 90 }, { cropped: true }]) expect(sourceRegions([region], 2, { ...geometry, ...change }).boxes).toHaveLength(0);
});
