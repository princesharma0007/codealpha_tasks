const button = document.getElementById('load-more');

if (button) {
    button.addEventListener('click', async () => {
        if (!button.dataset.cursor || button.disabled) return;

        button.disabled = true;
        button.textContent = 'Loading...';

        try {
            const res = await fetch('/products/more?cursor=' + encodeURIComponent(button.dataset.cursor));
            if (!res.ok) throw new Error('Failed');

            const data = await res.json();

            document.getElementById('products-grid')
                .insertAdjacentHTML('beforeend', data.html);

            button.dataset.cursor = data.nextCursor || '';

            if (!data.nextCursor) button.classList.add('hidden');

            document.getElementById('load-error').textContent = '';

        } catch (err) {
            document.getElementById('load-error').textContent = 'Could not load products.';
        } finally {
            button.disabled = false;
            button.textContent = 'Load More';
        }
    });
}