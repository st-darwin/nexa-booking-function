export default async ({ req, res, log, error }) => {
  if (req.method !== 'POST') {
    return res.json({ success: false, error: 'Method not allowed' }, 405);
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const duffelToken = process.env.DUFFEL_ACCESS_TOKEN;

    // ==========================================
    // 🛄 PIPELINE PIPING 1: LIVE ORDER CREATION
    // ==========================================
    if (body.action === 'create_order') {
      const { offerId, passenger } = body;

      if (!offerId || !passenger) {
        return res.json({ success: false, error: 'Missing reservation parameters' }, 400);
      }

      log(`[ORDER PROTOCOL] Fetching offer details to map passenger token nodes and pricing for ID: ${offerId}`);

      // 🔄 STEP 1: Fetch original offer metadata to extract pre-allocated passenger IDs & required price vectors
      const offerFetchResponse = await fetch(`https://api.duffel.com/air/offers/${offerId}`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${duffelToken}`,
          'Duffel-Version': 'v2'
        }
      });
      
      const offerDetails = await offerFetchResponse.json();

      if (!offerFetchResponse.ok) {
        error(`Failed to retrieve passenger offer context: ${JSON.stringify(offerDetails.errors)}`);
        return res.json({ success: false, error: 'Could not authenticate flight offer metadata from carrier.' });
      }

      const duffelPassengerId = offerDetails.data?.passengers?.[0]?.id;
      const totalAmount = offerDetails.data?.total_amount;
      const totalCurrency = offerDetails.data?.total_currency;

      if (!duffelPassengerId || !totalAmount || !totalCurrency) {
        return res.json({ success: false, error: 'Aviation system failed to resolve structural identity or pricing context.' });
      }

      // Dynamic Title Resolution to satisfy Duffel schema validation rules
      const passengerTitle = passenger.gender === 'm' ? 'mr' : 'ms';

      log(`[ORDER PROTOCOL] Initiating ticketing sequence for: ${passengerTitle.toUpperCase()}. ${passenger.first_name} ${passenger.last_name} | Amount: ${totalAmount} ${totalCurrency}`);

      // 🚀 STEP 2: Create the final order with verified passenger ID and Sandbox Wallet payment routing injected
      const orderResponse = await fetch('https://api.duffel.com/air/orders', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${duffelToken}`,
          'Duffel-Version': 'v2',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          data: {
            type: "instant",
            selected_offers: [offerId],
            passengers: [{
              id: duffelPassengerId,
              type: "adult",
              title: passengerTitle,
              given_name: passenger.first_name,
              family_name: passenger.last_name,
              gender: passenger.gender,       // 'm' or 'f'
              born_on: passenger.born_on,     // YYYY-MM-DD
              email: passenger.email,
              phone_number: passenger.phone_number // E.164 standard syntax
            }],
            payments: [{ // 🆕 Fixed: Passing required payment confirmation node to authorize ticketing instantly
              type: "balance",
              amount: totalAmount,
              currency: totalCurrency
            }]
          }
        })
      });

      const orderData = await orderResponse.json();

      if (!orderResponse.ok) {
        error(`Duffel order emission refused: ${JSON.stringify(orderData.errors)}`);
        return res.json({ success: false, error: orderData.errors?.[0]?.message || 'Order execution error' });
      }

      log(`[SUCCESS] Booking Reference Generated: ${orderData.data?.booking_reference}`);

      return res.json({
        success: true,
        data: {
          bookingReference: orderData.data.booking_reference,
          id: orderData.data.id,
          carrier: orderData.data.owner?.name,
          passengers: orderData.data.passengers,
          slices: orderData.data.slices
        }
      });
    }

    // ==========================================
    // 🔍 PIPELINE PIPING 2: FLIGHT OFFER MATRIX SEARCH
    // ==========================================
    const { origin, destination, departureDate } = body;

    if (!origin || !destination || !departureDate) {
      return res.json({ success: false, error: 'Missing parameters' }, 400);
    }

    log(`[SEARCH PROTOCOL] Querying routing from ${origin} to ${destination}`);

    const searchResponse = await fetch('https://api.duffel.com/air/offer_requests', {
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

    const duffelData = await searchResponse.json();
    
    if (!searchResponse.ok) {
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
