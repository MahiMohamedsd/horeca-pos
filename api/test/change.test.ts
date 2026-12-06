import { exactChange } from '../src/payment/change.js';

const m = (o: Record<number, number>) => new Map(Object.entries(o).map(([k, v]) => [Number(k), v]));
const obj = (p: Map<number, number> | null) => (p ? Object.fromEntries([...p].sort((a, b) => b[0] - a[0])) : null);

describe('exact change from the drawer (design pack §7.2)', () => {
  test('fewest pieces when the drawer has everything', () => {
    expect(obj(exactChange(1700, m({ 1000: 5, 500: 5, 200: 5, 100: 5 })))).toEqual({ 1000: 1, 500: 1, 200: 1 });
  });
  test('works around a missing denomination', () => {
    expect(obj(exactChange(1600, m({ 1000: 5, 200: 10 })))).toEqual({ 1000: 1, 200: 3 });
    expect(exactChange(1700, m({ 1000: 5, 200: 10 }))).toBeNull();
  });
  test('impossible when the pieces cannot make the amount', () => {
    expect(exactChange(1500, m({ 2000: 3 }))).toBeNull();
    expect(exactChange(30, m({ 20: 5 }))).toBeNull();
  });
  test('uses each physical piece once', () => {
    expect(obj(exactChange(400, m({ 200: 1, 100: 2 })))).toEqual({ 200: 1, 100: 2 });
    expect(exactChange(400, m({ 200: 1, 100: 1 }))).toBeNull();
  });
  test('greedy would fail, the search does not', () => {
    // 600 with 500×1 and 200×3: greedy takes 500 then is stuck; the answer is 200×3.
    expect(obj(exactChange(600, m({ 500: 1, 200: 3 })))).toEqual({ 200: 3 });
  });
  test('zero change needs no piece', () => {
    expect(obj(exactChange(0, m({})))).toEqual({});
  });
});
