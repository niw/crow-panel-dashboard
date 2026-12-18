export const WEATHER_RESPONSE = {
	current: { temperature_2m: 18.4, weather_code: 2, is_day: 1 },
	daily: { temperature_2m_max: [21.0], temperature_2m_min: [12.2], precipitation_probability_max: [30] },
	hourly: {
		time: Array.from({ length: 10 }, (_, hour) => `2026-11-14T${String(12 + hour).padStart(2, "0")}:00`),
		temperature_2m: [18, 18, 19, 19, 18, 17, 16, 15, 14, 13],
		weather_code: [2, 2, 3, 3, 3, 61, 61, 0, 0, 0],
		is_day: [1, 1, 1, 1, 1, 0, 0, 0, 0, 0],
	},
};

export function weatherResponse(): Response {
	return Response.json(WEATHER_RESPONSE);
}
