/**
 * Live updates (NFR-PRF-02): every screen of a restaurant keeps one Server-Sent Events stream
 * open and is told, right after a change is committed, which bill or table changed. Screens then
 * reload what they show. Events carry identifiers only, never amounts or names, so a stream
 * reveals nothing a screen could not read through the API.
 */
package com.horeca.pos.realtime;
