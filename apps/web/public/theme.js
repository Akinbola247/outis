// Runs before the page is drawn, so that dark mode never flashes white first. The switch itself is in src/theme.ts.
if (localStorage.getItem('outis/theme') === 'dark') document.documentElement.dataset.theme = 'dark';
