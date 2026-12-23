const form = document.getElementById('address-form');
const errorBox = document.getElementById('checkout-error');
const button = document.getElementById('pay-button');

function showError(message) {
    errorBox.textContent = message;
}

async function postJSON(url, body) {
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.message || 'Request failed');
    return data;
}

form.addEventListener('submit', async e => {
    e.preventDefault();
    showError('');

    try {
        await postJSON('/checkout/address', Object.fromEntries(new FormData(form)));
        location.reload();
    } catch (err) {
        showError(err.message);
    }
});

function editAddress(address) {
    for (const [key, value] of Object.entries(address)) {
        const input = form.elements[key];
        if (!input) continue;

        if (input.type === 'checkbox') input.checked = Boolean(value);
        else input.value = value;
    }

    form.elements.addressId.value = address.id;
    form.scrollIntoView({ behavior: 'smooth' });
}

async function deleteAddress(id) {
    if (!confirm('Delete this address?')) return;

    try {
        const res = await fetch('/checkout/address/' + encodeURIComponent(id), {
            method: 'DELETE'
        });
        if (!res.ok) throw new Error('Could not delete address');
        location.reload();
    } catch (err) {
        showError(err.message);
    }
}

button.addEventListener('click', async () => {
    const selected = document.querySelector('input[name="address"]:checked');

    if (!selected) return showError('Select a delivery address');
    if (typeof Razorpay === 'undefined') return showError('Razorpay not loaded');

    button.disabled = true;
    showError('');

    try {
        const order = await postJSON('/checkout/create-order', {
            addressId: selected.value
        });

        const rzp = new Razorpay({
            key: order.key,
            amount: order.amount,
            currency: order.currency,
            order_id: order.orderId,
            name: 'CARTFORGE',
            description: 'Shopping cart payment',
            prefill: {
                name: order.name,
                email: order.email,
                contact: order.phone
            },
            theme: { color: '#111827' },

            handler: async response => {
                try {
                    showError('Verifying payment...');
                    await postJSON('/checkout/verify-payment', response);
                    location.href = '/orders';
                } catch (err) {
                    showError(err.message + ' Check Orders before paying again.');
                    button.disabled = false;
                }
            },

            modal: {
                ondismiss: () => button.disabled = false
            }
        });

        rzp.on('payment.failed', e => {
            showError(e.error.description || 'Payment failed');
            button.disabled = false;
        });

        rzp.open();
    } catch (err) {
        showError(err.message);
        button.disabled = false;
    }
});