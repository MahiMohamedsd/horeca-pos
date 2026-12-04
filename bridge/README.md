# Print bridge

Small program that runs inside the restaurant and prints the tickets created in the cloud
(kitchen, bar, cancellations, bills). It needs Node.js 20+ and no other software.

1. In the back office, **Settings → Printers → Generate bridge token**. Copy the token (it is shown once).
2. On the till PC (or any always-on machine on the same network as the printers):

   ```
   POS_API_URL=https://your-pos-server  POS_BRIDGE_TOKEN=pb_...  node print-bridge.mjs
   ```

3. Give each printer a fixed IP and enter it in the back office as `192.168.1.50:9100`.

The staff screens show an alert when a ticket fails or when its outcome is unknown, and the
bridge status (online/offline). A failed ticket can be sent again, to the same or another printer.
