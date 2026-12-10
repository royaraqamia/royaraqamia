/**
 * The ceiling a picture's declared box is held to (#2326).
 *
 * One number, read by the reader that parses a header on the device and by the
 * schema that accepts the pair on the server: a client cannot send a box the
 * reader would have refused. It lives in its own module because both sides
 * import it and the reader is browser code — a contract that pulled the parser
 * into every chunk that names a chat attachment would pay for a function most
 * pages never call.
 */
export const IMAGE_SIDE_MAX = 65_535;
