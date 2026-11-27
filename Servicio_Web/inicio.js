// Arranque en Railway: servidor estático (server.js) + sincronización de pagos desde MotherDuck (sync_pagos.js).
require("./server.js");
require("./sync_pagos.js").iniciar();
