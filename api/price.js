// Price calculation engine for FlyttKlar
// All prices are inkl. moms after RUT

export const RED_DAYS_2026 = new Set([
  '2026-01-01','2026-01-06',
  '2026-04-03','2026-04-05','2026-04-06',
  '2026-05-01','2026-05-14','2026-05-24',
  '2026-06-06','2026-06-19','2026-06-20', // midsommarafton + midsommardagen
  '2026-10-31',
  '2026-12-24','2026-12-25','2026-12-26','2026-12-31' // julafton, jul, annandag, nyårsafton
]);

// Fixed holidays that are always red / OB (month-day)
const FIXED_OB = new Set([
  '01-01', // Nyårsdagen
  '01-06', // Trettondagen
  '05-01', // Första maj
  '06-06', // Nationaldagen
  '12-24', // Julafton
  '12-25', // Juldagen
  '12-26', // Annandag jul
  '12-31'  // Nyårsafton
]);

export function isWeekendOrRed(dateStr) {
  if (!dateStr) return false;
  const d = new Date(dateStr + 'T12:00:00');
  const day = d.getDay();
  if (day === 0 || day === 6) return true;

  // Fixed holidays any year
  const mmdd = dateStr.slice(5); // MM-DD
  if (FIXED_OB.has(mmdd)) return true;

  // Year-specific movable holidays (Easter, midsummer, etc.)
  return RED_DAYS_2026.has(dateStr);
}

// Realistic time model based on industry data:
// - Base ~2.5–3 min per m³ for loading+unloading with good access
// - Stairs without elevator: +35–50 min per floor for the load/unload phase
// - High floors (4–5+) without elevator can add several hours
export function calculatePrice(data, driveMinutes = 30, distanceKm = 0, fromCounty = '', toCounty = '') {
  const kvm = Number(data.kvm) || 0;
  const fromFloor = Number(data.from_floor) || 0;
  const toFloor = Number(data.to_floor) || 0;

  // Cubics = kvm * 0.4. "Nästan allt" = full volume.
  let cubics = kvm * 0.4;
  const vol = data.volume;
  if (vol === 'few') cubics *= 0.35;
  else if (vol === 'half') cubics *= 0.55;
  else if (vol === 'most') cubics *= 1.0;
  else if (vol === 'unsure') cubics *= 0.8;

  if (data.has_storage === 'ja' && data.storage_kvm) {
    cubics += Number(data.storage_kvm) * 0.5;
  }
  cubics = Math.max(4, Math.round(cubics * 10) / 10);

  // Elevator efficiency per side
  function sideFactor(hasElev, size, floor) {
    if (hasElev === 'ja') {
      if (size === 'stor') return 0.65;
      if (size === 'medium') return 0.8;
      return 0.9;
    }
    // No elevator – stairs get much slower with height
    if (floor <= 1) return 1.0;
    if (floor === 2) return 1.35;
    if (floor === 3) return 1.7;
    if (floor === 4) return 2.1;
    return 2.5 + (floor - 5) * 0.25; // floor 5+ is very slow
  }

  const fromF = sideFactor(data.from_elevator, data.from_elevator_size, fromFloor);
  const toF = sideFactor(data.to_elevator, data.to_elevator_size, toFloor);

  // Housing
  function hous(t) {
    if (t === 'villa') return 1.2;
    if (t === 'radhus') return 1.08;
    return 1;
  }
  const housingFactor = Math.max(hous(data.from_housing_type), hous(data.to_housing_type));

  // Crew + trucks (based on cubics and worst floor)
  const worstFloor = Math.max(fromFloor, toFloor);
  let movers = 2, trucks = 1, hourly = 590;

  if (cubics <= 30) {
    if (worstFloor >= 3) { movers = 3; trucks = 1; hourly = 850; }
    else { movers = 2; trucks = 1; hourly = 590; }
  } else if (cubics <= 40) {
    movers = 3; trucks = 2; hourly = 1090;
  } else if (cubics <= 59) {
    movers = 4; trucks = 2; hourly = 1200;
  } else {
    if (worstFloor >= 3 || driveMinutes > 15) {
      movers = 4; trucks = 3; hourly = 1200 + 300;
    } else {
      movers = 4; trucks = 2; hourly = 1200;
    }
  }

  // Work time
  // Base minutes per m³ (loading + unloading) for 2 movers with good access
  const basePerCubic = 2.8;
  let workMinutes = cubics * basePerCubic * housingFactor;

  // Apply the worse access factor more heavily to the load side
  workMinutes *= (fromF * 0.6 + toF * 0.4);

  // Extra absolute time for high stairs (industry: 30–60 min per floor)
  if (data.from_elevator !== 'ja' && fromFloor >= 2) {
    workMinutes += (fromFloor - 1) * 40;
  }
  if (data.to_elevator !== 'ja' && toFloor >= 2) {
    workMinutes += (toFloor - 1) * 25;
  }

  workMinutes = Math.max(90, workMinutes);
  const workHours = Math.round((workMinutes / 60) * 2) / 2;

  const driveHours = Math.round((driveMinutes / 60) * 2) / 2;
  const totalHours = workHours + driveHours;

  let basePrice = hourly * totalHours;

  let heavyCost = 0;
  if (data.heavy === true || data.heavy === 'on') heavyCost = 1000;

  const ob = isWeekendOrRed(data.date);
  if (ob) basePrice *= 1.5;

  // Milersättning – distanceKm already includes full route from Stockholm home base when needed
  const distanceMil = distanceKm / 10;
  // Mileage only for long jobs (quote.js already applied the 50 mil rule)
  const needsMileage = distanceMil >= 50;

  let mileageCost = 0;
  if (needsMileage) {
    mileageCost = Math.round(distanceMil * 40 * trucks);
  }

  const finalDriveHours = driveHours;
  const finalTotalHours = workHours + finalDriveHours;

  let finalBase = hourly * finalTotalHours;
  if (ob) finalBase *= 1.5;

  const total = Math.round(finalBase + heavyCost + mileageCost);

  return {
    cubics,
    movers,
    trucks,
    hourly,
    workHours,
    driveMinutes,
    driveHours: finalDriveHours,
    totalHours: finalTotalHours,
    returnTrip: needsMileage,
    heavyCost,
    mileageCost,
    distanceKm,
    distanceMil: Math.round(distanceMil * 10) / 10,
    ob,
    total,
    breakdown: {
      work: Math.round(hourly * workHours * (ob ? 1.5 : 1)),
      drive: Math.round(hourly * finalDriveHours * (ob ? 1.5 : 1)),
      heavy: heavyCost,
      mileage: mileageCost
    }
  };
}
