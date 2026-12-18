import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { WEAPONS } from '../data/weapons';

/**
 * Real-world specification guard rails (R2).
 *
 * Sources (checked 2026-12-18):
 *  - I-16 Type 10: airwar.ru/enc/fww2/i16-10.html, airpages.ru/ru/i16_10.shtml,
 *    flyingplastic.net/planes/i-16type10.html — M-25V 750 hp, 4 x 7.62 mm ShKAS
 *    (650 rpg synchronized + 900 rpg wing), span 9.0 m, area 14.54 m2,
 *    loaded weight 1716 kg, empty 1327 kg, two-blade AV-1 propeller.
 *  - I-153 (M-62): en.wikipedia.org/wiki/Polikarpov_I-153,
 *    aeropedia.com.au — M-62 1000 hp takeoff, 4 x ShKAS (~2600 rds total),
 *    span 10.0 m, area 22.14 m2, loaded 1765-1960 kg, two-bladed propeller,
 *    up to 200 kg bombs (2 x FAB-100 was a standard fit).
 *  - LaGG-3 series 11: airwar.ru/enc/fww2/lagg3-11.html,
 *    en.wikipedia.org/wiki/Lavochkin-Gorbunov-Gudkov_LaGG-3,
 *    wio.ru/tacftr/lag-rus.htm — M-105PA 1050 hp, one 20 mm ShVAK (120-160 rds)
 *    + one 12.7 mm Berezin UBS (220 rds), no ShKAS from the 11th series,
 *    span 9.8 m, area 17.62 m2, empty 2560 / loaded 3080 kg, 2 x bombs up to
 *    50 kg (FAB-50) on D3-40 racks or 6 RS-82 rockets, three-blade propeller.
 */
describe('aircraft facts match real-world sources', () => {
  it('I-16 Type 10: M-25V 750 hp, loaded 1716 kg, 4 ShKAS, two-blade prop', () => {
    const s = AIRCRAFT_SPECS.i16_type10;
    expect(s.enginePowerHp).toBeGreaterThanOrEqual(750);
    expect(s.enginePowerHp).toBeLessThanOrEqual(775);
    expect(s.massKg).toBeGreaterThanOrEqual(1700);
    expect(s.massKg).toBeLessThanOrEqual(1730);
    expect(s.wingSpanM).toBeGreaterThanOrEqual(8.8);
    expect(s.wingSpanM).toBeLessThanOrEqual(9.05);
    expect(s.wingAreaM2).toBeCloseTo(14.54, 1);
    expect(s.propBlades).toBe(2);
    expect(s.guns).toHaveLength(4);
    expect(s.guns.every((g) => g.weaponId === 'shkas_762')).toBe(true);
    // Synchronized cowl guns 650 rpg, wing guns 900 rpg (1800 total on wings).
    expect(s.guns.filter((g) => g.localPos[2] < -1.7).map((g) => g.ammo)).toEqual([650, 650]);
    expect(s.guns.filter((g) => g.attachedTo.startsWith('wing')).map((g) => g.ammo)).toEqual([900, 900]);
    // Max bomb load 200 kg: two FAB-50 racks are a valid historical fit.
    expect((s.bombs ?? []).reduce((sum, b) => sum + (b.bombId === 'fab_50' ? 50 : 100) * b.count, 0)).toBeLessThanOrEqual(200);
  });

  it('I-153: M-62 1000 hp, 4 ShKAS with 2600 rounds, two-blade prop, <=200 kg bombs', () => {
    const s = AIRCRAFT_SPECS.i153;
    expect(s.enginePowerHp).toBe(1000);
    expect(s.wingAreaM2).toBeGreaterThanOrEqual(22.0);
    expect(s.wingAreaM2).toBeLessThanOrEqual(22.2);
    expect(s.wingSpanM).toBeCloseTo(10.0, 1);
    expect(s.massKg).toBeGreaterThanOrEqual(1765);
    expect(s.massKg).toBeLessThanOrEqual(1960);
    expect(s.propBlades).toBe(2);
    expect(s.guns).toHaveLength(4);
    expect(s.guns.reduce((n, g) => n + g.ammo, 0)).toBeGreaterThanOrEqual(2470);
    expect(s.guns.reduce((n, g) => n + g.ammo, 0)).toBeLessThanOrEqual(2600);
    expect((s.bombs ?? []).reduce((sum, b) => sum + (b.bombId === 'fab_100' ? 100 : 50) * b.count, 0)).toBeLessThanOrEqual(200);
  });

  it('LaGG-3 series 11: M-105PA 1050 hp, ShVAK + UBS, no ShKAS, FAB-50 bombs, 3-blade prop', () => {
    const s = AIRCRAFT_SPECS.lagg3_11;
    expect(s.enginePowerHp).toBe(1050);
    expect(s.massKg).toBe(3080);
    expect(s.wingAreaM2).toBeCloseTo(17.62, 2);
    expect(s.wingSpanM).toBeCloseTo(9.8, 2);
    expect(s.propBlades).toBe(3);
    const weaponIds = s.guns.map((g) => g.weaponId).sort();
    expect(weaponIds).toEqual(['shvak_20', 'ub_127']);
    expect(WEAPONS.ub_127.caliberMm).toBe(12.7);
    expect(WEAPONS.shvak_20.caliberMm).toBe(20);
    const shvak = s.guns.find((g) => g.weaponId === 'shvak_20')!;
    const ubs = s.guns.find((g) => g.weaponId === 'ub_127')!;
    expect(shvak.ammo).toBeGreaterThanOrEqual(120);
    expect(shvak.ammo).toBeLessThanOrEqual(160);
    expect(ubs.ammo).toBeGreaterThanOrEqual(200);
    expect(ubs.ammo).toBeLessThanOrEqual(220);
    // Series 11 racks (D3-40) carried bombs up to 50 kg, not FAB-100.
    expect(s.bombs).toHaveLength(2);
    expect(s.bombs!.every((b) => b.bombId === 'fab_50')).toBe(true);
  });
});
