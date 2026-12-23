const button = document.getElementById('subscribe-button');
const message = document.getElementById('subscription-message');

async function postJSON(url, body = {}) {
    const res = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': document.getElementById('subscription-csrf').value
        },
        body: JSON.stringify(body)
    });

    if (!res.headers.get('content-type')?.includes('application/json'))
        throw new Error('Reload page and check login');

    const data = await res.json();
    if (!res.ok) throw new Error(data.message || 'Request failed');
    return data;
}

button.addEventListener('click', async () => {
    if (typeof Razorpay === 'undefined') {
        message.textContent = 'Razorpay not loaded';
        return;
    }

    button.disabled = true;
    message.textContent = '';

    try {
        const order = await postJSON('/subscription/create-order');

        const checkout = new Razorpay({
            key: order.key,
            amount: order.amount,
            currency: order.currency,
            order_id: order.orderId,
            name: 'CARTFORGE Express',
            description: '30-day prepaid plan',
            theme: { color: '#111827' },

            handler: async payment => {
                try {
                    message.textContent = 'Verifying payment...';
                    await postJSON('/subscription/verify-payment', payment);
                    location.reload();
                } catch (err) {
                    message.textContent = err.message + ' Check payment before paying again.';
                    button.disabled = false;
                }
            },

            modal: {
                ondismiss() {
                    message.textContent = 'Checkout closed. Check payment before retrying.';
                    button.disabled = false;
                }
            }
        });

        checkout.on('payment.failed', () => {
            message.textContent = 'Payment failed. Check payment status.';
            button.disabled = false;
        });

        checkout.open();

    } catch (err) {
        message.textContent = err.message;
        button.disabled = false;
    }
});

document.querySelectorAll('.check-subscription-payment').forEach(btn => {
    btn.addEventListener('click', async () => {
        btn.disabled = true;

        try {
            await postJSON('/subscription/recover/' + encodeURIComponent(btn.dataset.orderId));
            location.reload();
        } catch (err) {
            message.textContent = err.message;
            btn.disabled = false;
        }
    });
});