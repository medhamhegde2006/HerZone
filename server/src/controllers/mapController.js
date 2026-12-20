const { sendSuccess } = require('../utils/response');
const {
  orsAutocompleteQuerySchema,
  orsReverseQuerySchema,
  orsRouteSchema,
} = require('../utils/validators');
const routingService = require('../services/routingService');

async function autocomplete(req, res) {
  const { q, lat, lng } = orsAutocompleteQuerySchema.parse(req.query);
  const suggestions = await routingService.autocompleteDestinations({
    query: q,
    focusLat: lat ?? null,
    focusLng: lng ?? null,
  });
  return sendSuccess(res, { data: suggestions });
}

async function reverse(req, res) {
  const { lat, lng } = orsReverseQuerySchema.parse(req.query);
  const place = await routingService.reverseGeocode({ lat, lng });
  return sendSuccess(res, { data: place });
}

async function route(req, res) {
  const payload = orsRouteSchema.parse(req.body);
  const routeData = await routingService.calculateRoute(payload);
  return sendSuccess(res, { data: routeData });
}

module.exports = {
  autocomplete,
  reverse,
  route,
};
