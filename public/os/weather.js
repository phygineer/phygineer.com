// Weather is opt-in. Only the supplied place name and the resulting public
// coordinates are used, never browser geolocation or desktop data.
export async function currentWeather(city, signal, request = fetch) {
  const get = async url => {
    const response = await request(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    if (!response.ok) throw Error('Weather is unavailable.');
    return response.json();
  };
  const result = await get('https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(city));
  const place = result.results?.[0];
  if (!place) throw Error('City not found. Edit the widget to try another name.');
  const params = new URLSearchParams({
    latitude: place.latitude, longitude: place.longitude, current: 'temperature_2m,wind_speed_10m',
  });
  const { current } = await get('https://api.open-meteo.com/v1/forecast?' + params);
  if (!Number.isFinite(current?.temperature_2m)) throw Error('Weather is unavailable.');
  return {
    place: [place.name, place.country_code].filter(Boolean).join(', '),
    temperature: Math.round(current.temperature_2m) + ' °C',
    wind: 'Wind ' + Math.round(current.wind_speed_10m) + ' km/h',
  };
}
