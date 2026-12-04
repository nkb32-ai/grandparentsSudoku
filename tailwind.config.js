// Tailwind v3 config. Rebuild styles.css after changing classes in index.html:
//   npx tailwindcss@3 -i tailwind.input.css -o styles.css --minify
module.exports = {
    content: ['./index.html'],
    darkMode: 'class',
    theme: {
        extend: {
            fontFamily: {
                serif: ['Newsreader', 'Georgia', 'serif'],
                sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
                mono: ['JetBrains Mono', 'monospace'],
            },
            colors: {
                paper: {
                    bg: '#FAF8F5',
                    surface: '#F2EFE9',
                    elevated: '#FFFFFF',
                    border: '#D6D1C7',
                    heavy: '#1C1B18',
                    text: '#1C1B18',
                    muted: '#6E6A61',
                    accent: '#234E70', // Deep Editorial Navy
                    accentSoft: '#E3ECF4',
                    highlight: '#F0EBE1',
                    match: '#D8E6F2',
                    given: '#1C1B18',
                    user: '#1E568A',
                    error: '#B9382C',
                    errorBg: '#FBEAE8',
                },
                slate: {
                    bg: '#0E1013',
                    surface: '#16191E',
                    elevated: '#1E2229',
                    border: '#2E3440',
                    heavy: '#E5E9F0',
                    text: '#ECEFF4',
                    muted: '#8892A2',
                    accent: '#6BA4D9',
                    accentSoft: '#1D2D3E',
                    highlight: '#1A1F26',
                    match: '#23364B',
                    given: '#ECEFF4',
                    user: '#7CC0FF',
                    error: '#F26D61',
                    errorBg: '#361B19',
                }
            }
        }
    }
};
