//ocr process, listen image from contents js and respond text
//1. listen to get image from iframe host
//2. run PaddleOCR in a worker to get text from the image
//3. resend result to host
// Chrome and Edge read in the offscreen document instead (ocrOffscreen.js),
// where the worker may use several threads.

import { doPaddleOcr, isValidOcrRequest } from "/src/ocr/paddleHost.js";

window.addEventListener(
  "message",
  function ({ data, ports }) {
    // answer only through the port that came with the request; posting to the
    // parent window would let the page read the captured image and text
    var port = ports[0];
    // any page can embed this frame
    if (port && isValidOcrRequest(data)) {
      doPaddleOcr(data, port);
    }
  },
  false
);
