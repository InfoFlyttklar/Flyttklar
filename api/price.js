// Price calculation engine for FlyttKlar
// All prices are inkl. moms after RUT

export const RED_DAYS_2026 = new Set([
  '2026-01-01','2026-01-06','2026-04-03','2026-04-05','2026-04-06',
  '2026-05-01','2026-05-14','2026-05-24','2026-06-06','2026-06-20',
  '2026-10-31','2026-12-25','2026-12-26'
]);

export function isWeekendOrRed(dateStr) {
  if (!dateStr) return false;
  const d = new Date(dateStr + 'T12:00:00');
  const day = d.getDay(); // 0 Sun, 6 Sat
  if (day === 0 || day === 6) return true;
  return RED_DAYS_2026.has(dateStr);
}

export function calculatePrice(data, driveMinutes = 25) {
  const kvm = Number(data.kvm) || 0;
  const fromFloor = Number(data.from_floor) || 0;
  const toFloor = Number(data.to_floor) || 0;
  const floor = Math.max(fromFloor, toFloor); // worst floor drives difficulty
  let cubics = kvm * 0.4;

  // Volume adjustment
  const vol = data.volume;
  if (vol === 'few') cubics *= 0.3;
  else if (vol === 'half') cubics *= 0.55;
  else if (vol === 'most') cubics *= 0.9;
  else if (vol === 'unsure') cubics *= 0.75;

  // Storage adds volume
  if (data.has_storage === 'ja' && data.storage_kvm) {
    cubics += Number(data.storage_kvm) * 0.5;
  }

  cubics = Math.max(4, Math.round(cubics * 10) / 10);

  // Elevator efficiency – use the worse of from/to
  function elevFactor(hasElev, size, fl) {
    if (hasElev === 'ja') {
      if (size === 'stor') return 0.7;
      if (size === 'medium') return 0.85;
      return 0.95;
    }
    if (fl >= 2) return 1.25 + (fl - 2) * 0.08;
    return 1;
  }
  const fromElevF = elevFactor(data.from_elevator, data.from_elevator_size, fromFloor);
  const toElevF = elevFactor(data.to_elevator, data.to_elevator_size, toFloor);
  const elevatorFactor = Math.max(fromElevF, toElevF);

  // Housing type factor – use the more demanding
  function housFactor(t) {
    if (t === 'villa') return 1.25;
    if (t === 'radhus') return 1.1;
    return 1;
  }
  const housingFactor = Math.max(housFactor(data.from_housing_type), housFactor(data.to_housing_type));

  // Determine crew + trucks based on rules
  let movers = 2;
  let trucks = 1;
  let hourly = 590;

  if (cubics <= 30) {
    if (floor >= 3) { movers = 3; trucks = 1; hourly = 850; }
    else { movers = 2; trucks = 1; hourly = 590; }
  } else if (cubics <= 40) {
    movers = 3; trucks = 2; hourly = 1090;
  } else if (cubics <= 59) {
    movers = 4; trucks = 2; hourly = 1200;
  } else {
    // 60+
    if (floor >= 3) { movers = 4; trucks = 3; hourly = 1200 + 200; } // extra truck approximated via extra mover rate for now
    else if (driveMinutes > 15) { movers = 4; trucks = 3; hourly = 1200 + 200; }
    else { movers = 4; trucks = 2; hourly = 1200; }
  }

  // Work time estimate (hours)
  // Base: ~2.5 min per cubic for loading+unloading with 2 movers, adjusted
  const baseMinutesPerCubic = 3.2;
  let workMinutes = cubics * baseMinutesPerCubic * elevatorFactor * housingFactor;
  // Floor penalty if no good elevator
  if (data.elevator !== 'ja' && floor >= 1) {
    workMinutes += floor * 8;
  }
  // Minimum 90 min
  workMinutes = Math.max(90, workMinutes);
  const workHours = Math.round((workMinutes / 60) * 2) / 2; // round to 0.5

  // Drive time (both ways roughly, or one way as given)
  const driveHours = Math.round((driveMinutes / 60) * 2) / 2;

  const totalHours = workHours + driveHours;

  let basePrice = hourly * totalHours;

  // Heavy lift
  let heavyCost = 0;
  if (data.heavy === true || data.heavy === 'on') {
    heavyCost = 1000;
  }

  // OB 50% on weekends and red days
  const ob = isWeekendOrRed(data.date);
  if (ob) basePrice *= 1.5;

  const total = Math.round(basePrice + heavyCost);

  return {
    cubics,
    movers,
    trucks,
    hourly,
    workHours,
    driveMinutes,
    driveHours,
    totalHours,
    heavyCost,
    ob,
    total,
    breakdown: {
      work: Math.round(hourly * workHours * (ob ? 1.5 : 1)),
      drive: Math.round(hourly * driveHours * (ob ? 1.5 : 1)),
      heavy: heavyCost
    }
  };
}
