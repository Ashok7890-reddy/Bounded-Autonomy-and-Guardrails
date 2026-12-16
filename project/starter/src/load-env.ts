/**
 * Loads .env into process.env. Import this module FIRST in any entry point:
 * ES imports run in order, and other modules (e.g. the logger) read process.env when they load.
 */
import * as dotenv from 'dotenv';

dotenv.config({ quiet: true });
