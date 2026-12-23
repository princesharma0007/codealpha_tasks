function guestItems() {
    try {
        const items = JSON.parse(localStorage.getItem('cartItems') || '[]');
        return Array.isArray(items) ? items : [];
    } catch {
        return [];
    }
}

let syncing = null;

function syncCart() {
    if (!window.cartLoggedIn || !guestItems().length) return Promise.resolve(false);
    if (syncing) return syncing;

    const items = guestItems();

    syncing = (async () => {
        try {
            const res = await fetch('/cart/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ items })
            });

            if (!res.ok) return false;

            const current = guestItems();

            for (const sent of items) {
                const item = current.find(i => i.productId === sent.productId);
                if (item) item.quantity -= sent.quantity;
            }

            const remaining = current.filter(i => i.quantity > 0);

            if (remaining.length)
                localStorage.setItem('cartItems', JSON.stringify(remaining));
            else
                localStorage.removeItem('cartItems');

            return true;
        } catch {
            return false;
        } finally {
            syncing = null;
        }
    })();

    return syncing;
}

async function addToCart(productId) {
    if (!window.cartLoggedIn) {
        const items = guestItems();
        const item = items.find(i => i.productId === productId);

        if (item) item.quantity = Math.min(item.quantity + 1, 100);
        else items.push({ productId, quantity: 1 });

        localStorage.setItem('cartItems', JSON.stringify(items));
        return;
    }

    await syncCart();

    try {
        const res = await fetch('/cart/add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ productId })
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'Could not add product');

    } catch (error) {
        alert(error.message);
    }
}

async function updateCart(productId, quantity) {
    if (!window.cartLoggedIn) {
        if (!Number.isInteger(quantity) || quantity < 0 || quantity > 100) return;
        const items = guestItems();
        const item = items.find(entry => entry.productId === productId);
        if (!item) return;
        if (quantity === 0) items.splice(items.indexOf(item), 1);
        else item.quantity = quantity;
        localStorage.setItem('cartItems', JSON.stringify(items));
        await loadGuestCart();
        return;
    }
    try {
        const res = await fetch('/cart/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ productId, quantity })
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'Could not update cart');

        location.reload();
    } catch (error) {
        alert(error.message);
    }
}

if (window.cartLoggedIn) {
    syncCart().then(changed => {
        if (location.pathname !== '/cart') return;

        if (changed) location.reload();
        else if (guestItems().length) {
            const notice = document.getElementById('cart-sync-error');
            if (notice) notice.textContent = 'Cart sync failed. Refresh to retry.';
        }
    });
}

async function loadGuestCart() {
    if (window.cartLoggedIn || location.pathname !== '/cart') return;
    try {
        const response = await fetch('/cart?items=' + encodeURIComponent(JSON.stringify(guestItems())));
        if (!response.ok) throw new Error('Could not check guest cart stock. Refresh to retry.');
        const page = new DOMParser().parseFromString(await response.text(), 'text/html');
        const content = page.getElementById('cart-content');
        if (!content) throw new Error('Could not load guest cart. Refresh to retry.');
        document.getElementById('cart-content').replaceWith(content);
    } catch (error) {
        document.getElementById('cart-sync-error').textContent = error.message;
        const checkout = document.getElementById('checkout-button');
        if (checkout) checkout.replaceWith(document.createTextNode('Stock could not be checked. Refresh before checkout.'));
    }
}
loadGuestCart();
