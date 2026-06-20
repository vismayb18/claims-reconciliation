const { createApp } = require('./app');
const PORT = process.env.PORT || 4001;
const { app } = createApp();
app.listen(PORT, () => console.log(`Claims API running on http://localhost:${PORT}`));
