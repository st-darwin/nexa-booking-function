export default async ({ req, res, log, error }) => {
  if (req.method !== 'POST') {
    return res.json({ success: false, error: 'Method not allowed' }, 405);
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { origin, destination, departureDate } = body;

    if (!origin || !destination || !departureDate) {
      return res.json({ success: false, error: 'Missing parameters' }, 400);
    }

    const duffelToken = process.env.DUFFEL_ACCESS_TOKEN;

    const response = await fetch('https://api.duffel.com/air/offer_requests', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${duffelToken}`,
        'Duffel-Version': 'v2', 
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        data: {
          slices: [{ origin, destination, departure_date: departureDate }],
          passengers: [{ type: "adult" }],
          cabin_class: "economy"
        }
      })
    });

    const duffelData = await response.json();
    
    if (!response.ok) {
      error(`Duffel rejected payload: ${JSON.stringify(duffelData.errors)}`);
      return res.json({ success: false, error: duffelData.errors?.[0]?.message || 'Travel API Error' });
    }

    const offers = duffelData.data?.offers || [];
    if (offers.length === 0) {
      return res.json({ success: false, error: 'No live flights found.' });
    }

    const cheapestOffer = offers[0];
    const rawBaseCost = parseFloat(cheapestOffer.total_amount);

    // 8% Nexa Platform Fee Math
    const nexaPlatformFee = rawBaseCost * 0.08;
    const grandTotalPayable = rawBaseCost + nexaPlatformFee;

    log(`[SUCCESS] Base Cost: $${rawBaseCost} | Nexa Cut: $${nexaPlatformFee}`);

    return res.json({
      success: true,
      offerId: cheapestOffer.id,
      airlineName: cheapestOffer.owner.name,
      baseTicketCost: rawBaseCost,
      platformFee: nexaPlatformFee,
      totalPriceToPay: grandTotalPayable,
      expiresAt: cheapestOffer.expires_at
    });

  } catch (err) {
    error(`Execution thread breakdown: ${err.message}`);
    return res.json({ success: false, error: err.message });
  }
};