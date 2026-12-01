// Prints the seat list (id, zone) as JSON; used by make_qr.py
const F = require('../js/floors.js');
console.log(JSON.stringify(F.SEATS.map(s => ({ id: s.id, floor: s.floor, zoneName: s.zoneName }))));
