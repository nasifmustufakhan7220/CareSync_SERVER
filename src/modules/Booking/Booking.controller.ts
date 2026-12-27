import type { NextFunction, Request, Response } from "express";
import { createBooking } from "./Booking.service.ts";

export const createBookingHandler = async(req:Request,res:Response, next:NextFunction)=>{
    try{
        if(!req.user){
            res.status(401).json({message:"Unauthorized"})
            return;
        }

        const input = req.body;
        const booking = await createBooking(req.user.userId,input);
        res.status(201).json(booking);
    }catch(error){
        next(error)
    }
}
