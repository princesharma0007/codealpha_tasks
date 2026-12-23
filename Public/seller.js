document.querySelectorAll('form[data-confirm]').forEach(form => {
    form.addEventListener('submit', e => {
        if (!confirm(form.dataset.confirm)) e.preventDefault();
    });
});

async function loadAnalytics() {
    const errorBox = document.getElementById('analytics-error');
    if (!errorBox) return;

    try {
        const res = await fetch('/seller/analytics/data');
        if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
            throw new Error('Could not load analytics');
        }

        const data = await res.json();
        const body = document.getElementById('sales-rows');

        for (const sale of data.sales) {
            const row = document.createElement('tr');

            for (const value of [
                sale.name,
                sale.quantity,
                '₹' + sale.revenue.toLocaleString('en-IN'),
                new Date(sale.date).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })
            ]) {
                const cell = document.createElement('td');
                cell.textContent = value;
                cell.className = 'p-3';
                row.appendChild(cell);
            }

            body.appendChild(row);
        }

        if (typeof Chart === 'undefined') {
            throw new Error('Charts could not load');
        }

        function chart(id, type, rows, value, label) {
            new Chart(document.getElementById(id), {
                type,
                data: {
                    labels: rows.map(r => r._id),
                    datasets: [{
                        label,
                        data: rows.map(r => r[value]),
                        backgroundColor: type === 'doughnut'
                            ? ['#111827', '#9ca3af', '#d1d5db'] : '#9ca3af',
                        borderColor: '#111827',
                        borderWidth: 1
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    ...(type === 'doughnut' ? {} : { scales: { y: { beginAtZero: true } } })
                }
            });
        }

        chart('daily-chart', 'line', data.daily, 'revenue', 'Revenue (₹)');
        chart('monthly-chart', 'line', data.monthly, 'revenue', 'Revenue (₹)');

        new Chart(document.getElementById('products-chart'), {
            type: 'bar',
            data: {
                labels: data.products.map(p => p.name),
                datasets: [{
                    label: 'Units sold',
                    data: data.products.map(p => p.units),
                    backgroundColor: '#9ca3af'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: { y: { beginAtZero: true } }
            }
        });

        chart('status-chart', 'doughnut', data.statuses, 'orders', 'Order count');

    } catch (error) {
        errorBox.textContent = error.message;
    }
}

loadAnalytics();