// Arranque en Railway: servidor estático (server.js) + sincronización de pagos y de contactos desde MotherDuck.
require("./server.js");
require("./sync_pagos.js").iniciar();
require("./sync_contactos.js").iniciar();
