# Final_Project

BMIS 235 final project: the **Start-By Planner**, a small web tool that tells you the day to *start* each assignment instead of only the day it is due.

## Files

All site files live in the `public/` folder. `wrangler.jsonc` tells Cloudflare to publish that folder.

- `index.html` is the home page: the problem, the solution, and "Did it work?"
- `planner.html` and `planner.js` are the tool. It runs fully in the browser and saves to local storage.
- `presentation.html` is the landing slide. `takeaways.html` is the second slide.
- `style.css` is shared styling.

No build step is needed. It is plain HTML, CSS and JavaScript, hosted on Cloudflare.
