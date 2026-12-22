const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { OrderError, loadProducts, priceOrder } = require('../lib/pricing');

const products = loadProducts();

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' },
      body: '',
    };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Método não permitido' }) };
  }

  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json',
  };

  try {
    const body = JSON.parse(event.body);
    const { amount, items, customer } = body;

    if (!amount || !items || !customer) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Dados incompletos' }) };
    }

    // The total comes from our own price list, never from the browser.
    const { lines, totalCents } = priceOrder(items, products);
    // The page showed another total (an old tab, or a changed request): never charge an unseen price.
    if (Math.round(parseFloat(amount) * 100) !== totalCents) {
      throw new OrderError('Os preços foram atualizados. Recarregue a página e tente novamente.');
    }

    const paymentIntent = await stripe.paymentIntents.create({
      amount: totalCents,
      currency: 'eur',
      // Deixar o Stripe gerir automaticamente os métodos activos na conta
      automatic_payment_methods: {
        enabled: true,
        allow_redirects: 'always',
      },
      description: `Viveiros da Gabrieira — ${lines.length} produto(s)`,
      receipt_email: customer.email,
      metadata: {
        customer_name: customer.name,
        customer_email: customer.email,
        customer_phone: customer.phone || '',
        customer_address: customer.address || '',
        customer_postal_code: customer.postalCode || '',
        customer_city: customer.city || '',
        customer_district: customer.district || '',
        items: JSON.stringify(lines.map(i => `${i.name} x${i.qty}`)),
        items_ids: JSON.stringify(lines.map(i => ({ IdProduct: `VG${i.id}`, Qty: i.qty, Price: i.price }))),
        total_amount: (totalCents / 100).toFixed(2),
      },
    });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ clientSecret: paymentIntent.client_secret }),
    };

  } catch (error) {
    if (error instanceof OrderError) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: error.message }) };
    }
    console.error('Erro Stripe:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: error.message }),
    };
  }
};
