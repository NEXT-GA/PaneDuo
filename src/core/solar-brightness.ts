const radians = Math.PI / 180;
const minute = 60_000;
const day = 1440 * minute;

export type SolarDay = { sunrise: number; sunset: number } | { daylight: boolean };

// NOAA's fractional-year approximation, with an apparent sunrise altitude of −0.833°.
export function solarDay(date: Date, latitude: number, longitude: number): SolarDay {
  const year = date.getFullYear();
  const midnight = Date.UTC(year, date.getMonth(), date.getDate());
  const start = Date.UTC(year, 0, 1);
  const days = (Date.UTC(year + 1, 0, 1) - start) / day;
  const angle = 2 * Math.PI * (midnight - start) / day / days;
  const equation = 229.18 * (.000075 + .001868 * Math.cos(angle) - .032077 * Math.sin(angle)
    - .014615 * Math.cos(2 * angle) - .040849 * Math.sin(2 * angle));
  const declination = .006918 - .399912 * Math.cos(angle) + .070257 * Math.sin(angle)
    - .006758 * Math.cos(2 * angle) + .000907 * Math.sin(2 * angle)
    - .002697 * Math.cos(3 * angle) + .00148 * Math.sin(3 * angle);
  const lat = latitude * radians;
  const zenith = Math.cos(90.833 * radians);
  const cosHour = (zenith - Math.sin(lat) * Math.sin(declination)) / (Math.cos(lat) * Math.cos(declination));
  if (cosHour >= 1 || cosHour <= -1) return { daylight: cosHour <= -1 };
  const transit = 720 - 4 * longitude - equation;
  const arc = 4 * Math.acos(cosHour) / radians;
  return { sunrise: midnight + (transit - arc) * minute, sunset: midnight + (transit + arc) * minute };
}

export function daylightFraction(now: Date, latitude: number, longitude: number, transitionMinutes: number) {
  const today = solarDay(now, latitude, longitude);
  if ('daylight' in today) return today.daylight ? 1 : 0;
  const half = transitionMinutes * minute / 2;
  const time = now.getTime();
  let level = 0;
  for (const offset of [-1, 0, 1]) {
    const nearby = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12);
    const event = solarDay(nearby, latitude, longitude);
    if ('daylight' in event) continue;
    const ramp = (delta: number) => {
      const fraction = Math.max(0, Math.min(1, (delta + half) / (2 * half)));
      return fraction * fraction * (3 - 2 * fraction);
    };
    level = Math.max(level, Math.min(ramp(time - event.sunrise), ramp(event.sunset - time)));
  }
  return level;
}

export function solarBrightnessTarget({ day, night }: { day: number; night: number }, daylight: number) {
  return Math.round(night + (day - night) * daylight);
}
