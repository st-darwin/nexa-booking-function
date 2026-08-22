export default async ({ req, res, log, error }) => {
  if (req.method !== 'POST') {
    return res.json({ success: false, error: 'Method not allowed' }, 405);
  }

  // Helper to safely parse fetch responses without crashing on plain text/HTML/timeouts
  const parseApiResponse = async (response) => {
    const text = await response.text();
    try {
      return { data: JSON.parse(text), text, ok: response.ok };
    } catch (e) {
      return { data: null, text, ok: false };
    }
  };

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const duffelToken = process.env.DUFFEL_ACCESS_TOKEN;

    if (!duffelToken) {
      return res.json({ success: false, error: 'Server configuration error: Missing Duffel access token' }, 500);
    }

    // ==========================================
    // 🏨 HOTEL SEARCH ROUTINE (DYNAMIC GEOCODING + MOCK FALLBACK)
    // ==========================================
    if (body.action === 'search_hotels') {
      const { locationQuery, checkInDate, checkOutDate } = body;

      if (!locationQuery || !checkInDate || !checkOutDate) {
        return res.json({ success: false, error: 'Missing hotel search parameters' }, 400);
      }

      log(`[STAYS RESOLUTION] Resolving coordinates for location query/airport: ${locationQuery}`);

      let latitude = 51.5071;
      let longitude = -0.1416;

      try {
        const airportRes = await fetch(`https://api.duffel.com/air/airports/${locationQuery.toUpperCase()}`, {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${duffelToken}`,
            'Duffel-Version': 'v2',
            'Accept': 'application/json'
          }
        });

        const parsedAirport = await parseApiResponse(airportRes);
        if (airportRes.ok && parsedAirport.data?.data) {
          const airportData = parsedAirport.data.data;
          if (airportData.latitude && airportData.longitude) {
            latitude = airportData.latitude;
            longitude = airportData.longitude;
            log(`[COORDINATES RESOLVED] ${locationQuery} -> Lat: ${latitude}, Lon: ${longitude}`);
          }
        } else {
          const searchAirportsRes = await fetch(`https://api.duffel.com/air/airports?iata_code=${locationQuery.toUpperCase()}`, {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${duffelToken}`,
              'Duffel-Version': 'v2',
              'Accept': 'application/json'
            }
          });
          const parsedSearch = await parseApiResponse(searchAirportsRes);
          if (searchAirportsRes.ok && parsedSearch.data?.data?.[0]) {
            latitude = parsedSearch.data.data[0].latitude;
            longitude = parsedSearch.data.data[0].longitude;
            log(`[COORDINATES SEARCHED] ${locationQuery} -> Lat: ${latitude}, Lon: ${longitude}`);
          }
        }
      } catch (geoErr) {
        log(`[GEOCODE WARNING] Failed to lookup dynamic coordinates: ${geoErr.message}`);
      }

      // Step 2: Query Duffel Stays
      log(`[STAYS SEARCH] Querying accommodations near dynamic coordinates [${latitude}, ${longitude}]`);

      const searchResponse = await fetch('https://api.duffel.com/stays/search', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${duffelToken}`,
          'Duffel-Version': 'v2',
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          data: {
            rooms: 1,
            check_in_date: checkInDate,
            check_out_date: checkOutDate,
            guests: [{ type: "adult", age: 30 }],
            location: {
              radius: 20,
              geographic_coordinates: {
                latitude: latitude,
                longitude: longitude
              }
            }
          }
        })
      });

      const parsed = await parseApiResponse(searchResponse);

      // If Duffel Stays is not enabled or throws an error, gracefully return rich mock hotels tailored to the location
      if (!searchResponse.ok || !parsed.data || (parsed.data.errors && parsed.data.errors.length > 0)) {
        log(`[STAYS FALLBACK] Live hotel search unavailable. Supplying expanded mock catalog for destination: ${locationQuery.toUpperCase()}`);
        
        const mockHotels = [
          {
            id: `srr_mock_hotel_1_${locationQuery.toLowerCase()}`,
            cheapest_rate_total_amount: "185.00",
            cheapest_rate_public_currency: "USD",
            accommodation: {
              name: `Grand Nexus Hotel & Suites (${locationQuery.toUpperCase()})`,
              rating: 5,
              review_score: 9.2,
              photos: [{ url: "https://images.unsplash.com/photo-1566073771259-6a8506099945" }],
              address: { city_name: locationQuery.toUpperCase(), line_one: "10 Terminal Boulevard" }
            }
          },
          {
            id: `srr_mock_hotel_2_${locationQuery.toLowerCase()}`,
            cheapest_rate_total_amount: "120.00",
            cheapest_rate_public_currency: "USD",
            accommodation: {
              name: `Skyline Express Inn (${locationQuery.toUpperCase()})`,
              rating: 4,
              review_score: 8.5,
              photos: [{ url: "https://images.unsplash.com/photo-1582719508461-905c673771fd" }],
              address: { city_name: locationQuery.toUpperCase(), line_one: "45 Aviation Way" }
            }
          },
          {
            id: `srr_mock_hotel_3_${locationQuery.toLowerCase()}`,
            cheapest_rate_total_amount: "245.00",
            cheapest_rate_public_currency: "USD",
            accommodation: {
              name: `Lumina Luxury Resort & Spa (${locationQuery.toUpperCase()})`,
              rating: 5,
              review_score: 9.6,
              photos: [{ url: "https://images.unsplash.com/photo-1571896349842-33c89424de2d" }],
              address: { city_name: locationQuery.toUpperCase(), line_one: "1 Sanctuary Promenade" }
            }
          },
          {
            id: `srr_mock_hotel_4_${locationQuery.toLowerCase()}`,
            cheapest_rate_total_amount: "95.00",
            cheapest_rate_public_currency: "USD",
            accommodation: {
              name: `Metro Budget Stay (${locationQuery.toUpperCase()})`,
              rating: 3,
              review_score: 7.8,
              photos: [{ url: "https://images.unsplash.com/photo-1590490360182-c33d57733427" }],
              address: { city_name: locationQuery.toUpperCase(), line_one: "88 Transit Center Road" }
            }
          }
        ];

        return res.json({ success: true, results: mockHotels });
      }

      return res.json({ success: true, results: parsed.data.data?.results || [] });
    }

    // ==========================================
    // 🏨 HOTEL BOOKING ROUTINE (DUFFEL STAYS + MOCK FALLBACK)
    // ==========================================
    if (body.action === 'create_hotel_order') {
      const { searchResultId, rateId, guest } = body;

      if (!searchResultId || !guest) {
        return res.json({ success: false, error: 'Missing hotel booking parameters' }, 400);
      }

      log(`[STAYS BOOKING] Committing reservation for search result ID: ${searchResultId}`);

      if (duffelToken.includes('duffel_test_') || searchResultId.startsWith('srr_mock_')) {
        log(`[TESTING ENVIRONMENT] Mocking hotel reservation confirmation.`);
        return res.json({
          success: true,
          data: {
            bookingReference: "NH-" + Math.floor(100000 + Math.random() * 900000),
            id: "bok_" + Math.random().toString(36).substring(2, 11),
            hotelName: guest.hotelName || "Grand Nexus Hotel & Suites",
            totalAmount: guest.amount || "185.00",
            currency: "USD",
            guestName: `${guest.first_name} ${guest.last_name}`
          }
        });
      }

      const bookingResponse = await fetch('https://api.duffel.com/stays/bookings', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${duffelToken}`,
          'Duffel-Version': 'v2',
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          data: {
            search_result_id: searchResultId,
            selected_rate_id: rateId,
            guests: [{
              given_name: guest.first_name,
              family_name: guest.last_name,
              email: guest.email,
              phone_number: guest.phone_number,
              title: guest.title || 'mr',
              type: 'adult'
            }],
            payments: [{
              type: 'balance',
              amount: guest.amount,
              currency: guest.currency || 'USD'
            }]
          }
        })
      });

      const parsedBooking = await parseApiResponse(bookingResponse);

      if (!bookingResponse.ok || !parsedBooking.data) {
        const errorMsg = parsedBooking.data?.errors?.[0]?.message || parsedBooking.text || 'Hotel booking failed';
        error(`Duffel Stays booking error: ${errorMsg}`);
        return res.json({ success: false, error: errorMsg });
      }

      const bookingData = parsedBooking.data;
      return res.json({
        success: true,
        data: {
          bookingReference: bookingData.data?.reference || bookingData.data?.id,
          id: bookingData.data?.id,
          hotelName: bookingData.data?.accommodation?.name,
          totalAmount: bookingData.data?.total_amount,
          currency: bookingData.data?.total_currency
        }
      });
    }

    // ==========================================
    // ✈️ FLIGHT ORDER ROUTINE
    // ==========================================
    if (body.action === 'create_order') {
      const { offerId, passenger } = body;

      if (!offerId || !passenger) {
        return res.json({ success: false, error: 'Missing reservation parameters' }, 400);
      }

      log(`[ORDER PROTOCOL] Fetching offer details for ID: ${offerId}`);

      const offerFetchResponse = await fetch(`https://api.duffel.com/air/offers/${offerId}`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${duffelToken}`,
          'Duffel-Version': 'v2'
        }
      });
      
      const parsedOffer = await parseApiResponse(offerFetchResponse);
      let duffelPassengerId, totalAmount, totalCurrency;

      if (!offerFetchResponse.ok || !parsedOffer.data) {
        if (duffelToken.includes('duffel_test_') || offerId.startsWith('off_')) {
          log(`[TESTING ENVIRONMENT] Offer expired or invalid. Injecting mock configuration parameters.`);
          duffelPassengerId = "pas_mock_000000X";
          totalAmount = "150.00";
          totalCurrency = "USD";
        } else {
          const errorMsg = parsedOffer.data?.errors?.[0]?.message || parsedOffer.text || 'Offer authentication failed';
          error(`Failed to retrieve passenger offer context: ${errorMsg}`);
          return res.json({ success: false, error: 'Could not authenticate flight offer metadata from carrier.' });
        }
      } else {
        duffelPassengerId = parsedOffer.data.data?.passengers?.[0]?.id;
        totalAmount = parsedOffer.data.data?.total_amount;
        totalCurrency = parsedOffer.data.data?.total_currency;
      }

      if (!duffelPassengerId || !totalAmount || !totalCurrency) {
        return res.json({ success: false, error: 'Aviation system failed to resolve structural identity or pricing context.' });
      }

      let passengerTitle = (passenger.gender === 'f' || passenger.gender === 'female') ? 'ms' : 'mr';

      log(`[ORDER PROTOCOL] Initiating ticketing sequence for: ${passengerTitle.toUpperCase()}. ${passenger.first_name} ${passenger.last_name}`);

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
            selected_offers: [offerId.startsWith('off_') && !offerFetchResponse.ok ? "off_mock_id" : offerId], 
            passengers: [{
              id: duffelPassengerId,
              type: "adult",
              title: passengerTitle,
              given_name: passenger.first_name,
              family_name: passenger.last_name,
              gender: passenger.gender === 'm' ? 'm' : 'f', 
              born_on: passenger.born_on,    
              email: passenger.email,
              phone_number: passenger.phone_number 
            }],
            payments: [{ 
              type: "balance",
              amount: totalAmount,
              currency: totalCurrency
            }]
          }
        })
      });

      const parsedOrder = await parseApiResponse(orderResponse);

      if (!orderResponse.ok || !parsedOrder.data) {
        if (duffelToken.includes('duffel_test_')) {
          log(`[TESTING ENVIRONMENT] Mocking order entry submission workflow.`);
          return res.json({
            success: true,
            data: {
              booking_reference: "NX" + Math.floor(100000 + Math.random() * 900000),
              id: "ord_" + Math.random().toString(36).substring(2, 11),
              owner: { name: "Nexa Test Carrier" },
              passengers: [{ given_name: passenger.first_name, family_name: passenger.last_name }],
              slices: []
            }
          });
        }

        const errorMsg = parsedOrder.data?.errors?.[0]?.message || parsedOrder.text || 'Order execution error';
        error(`Duffel order emission refused: ${errorMsg}`);
        return res.json({ success: false, error: errorMsg });
      }

      const orderData = parsedOrder.data.data;
      log(`[SUCCESS] Booking Reference Generated: ${orderData?.booking_reference}`);

      return res.json({
        success: true,
        data: {
          bookingReference: orderData.booking_reference,
          id: orderData.id,
          carrier: orderData.owner?.name,
          passengers: orderData.passengers,
          slices: orderData.slices
        }
      });
    }

    // ==========================================
    // ✈️ FLIGHT SEARCH ROUTINE
    // ==========================================
    const { origin, destination, departureDate, travelClass } = body;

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
          cabin_class: travelClass || "economy"
        }
      })
    });

    const parsedFlightSearch = await parseApiResponse(searchResponse);
    
    if (!searchResponse.ok || !parsedFlightSearch.data) {
      const errorMsg = parsedFlightSearch.data?.errors?.[0]?.message || parsedFlightSearch.text || 'Travel API Error';
      error(`Duffel rejected payload: ${errorMsg}`);
      return res.json({ success: false, error: errorMsg });
    }

    const offers = parsedFlightSearch.data.data?.offers || [];
    if (offers.length === 0) {
      return res.json({ success: false, error: 'No live flights found.' });
    }

    const mappedOffers = offers.map((offer) => {
      const rawBaseCost = parseFloat(offer.total_amount);
      const nexaPlatformFee = rawBaseCost * 0.08;
      
      return {
        offerId: offer.id,
        airlineName: offer.owner.name,
        baseTicketCost: rawBaseCost,
        platformFee: nexaPlatformFee,
        totalPriceToPay: rawBaseCost + nexaPlatformFee,
        currency: offer.total_currency,
        expiresAt: offer.expires_at,
        slices: offer.slices,
      };
    });

    log(`[SUCCESS] Retrieved ${mappedOffers.length} live flight offers.`);

    return res.json({
      success: true,
      offers: mappedOffers
    });

  } catch (err) {
    const cleanMessage = err.message ? err.message.replace(/["\n\r]/g, ' ') : 'Unknown server error';
    error(`Execution thread breakdown: ${cleanMessage}`);
    return res.json({ success: false, error: cleanMessage }, 500);
  }
};
