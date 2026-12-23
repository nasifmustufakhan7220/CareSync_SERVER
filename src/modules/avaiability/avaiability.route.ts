import express, { type Request, type Response } from 'express';
import app from '../../app.ts';

const router = express.Router();

router.get('/events', (req: Request, res: Response) => {
  res.send('events');
});

// mount the router on an app
app.use('/calendar', router);