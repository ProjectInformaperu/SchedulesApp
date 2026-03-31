import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { VisitReport } from './entities/visit-report.entity';
import { ClientCreditInfo } from '../clients/entities/client-credit-info.entity';
import { EventsGateway } from '../events/events.gateway';

import { Client } from '../clients/entities/client.entity';

@Injectable()
export class ReportsService {
  constructor(
    @InjectRepository(VisitReport)
    private readonly reportRepository: Repository<VisitReport>,
    @InjectRepository(ClientCreditInfo)
    private readonly creditRepository: Repository<ClientCreditInfo>,
    @InjectRepository(Client)
    private readonly clientRepository: Repository<Client>,
    private readonly eventsGateway: EventsGateway,
  ) {}

  private parseDate(val: any): string | null {
    if (!val || val === "" || val === "null" || val === "undefined") return null;
    if (typeof val !== 'string') return val;
    
    // Handle DDMMYYYY format (8 digits) - common in mobile input masks
    if (/^\d{8}$/.test(val)) {
      const day = val.substring(0, 2);
      const month = val.substring(2, 4);
      const year = val.substring(4, 8);
      return `${year}-${month}-${day}`;
    }
    
    // If it's too short to be a date (like "1"), return null to avoid DB error
    if (val.length < 4) return null;
    
    return val;
  }

  async createSyncReport(payload: any) {
    // 1. Crear el reporte de visita
    const reportData: any = {
      client: { id: payload.client_id },
      worker: { id: payload.worker_id },
      data: payload.data,
      event_timestamp: payload.event_timestamp ? new Date(payload.event_timestamp) : new Date(),
      sync_status: 'sincronizado',
    };

    // Solo asignar campos opcionales si existen — evita UpdateValuesMissingError
    if (payload.travel_time_seconds != null) reportData.travel_time_seconds = payload.travel_time_seconds;
    if (payload.visit_time_seconds != null) reportData.visit_time_seconds = payload.visit_time_seconds;
    if (payload.photos && payload.photos.length > 0) reportData.photos = payload.photos;
    if (payload.location_at_report) {
      reportData.location_at_report = {
        type: 'Point',
        coordinates: [payload.location_at_report.lng, payload.location_at_report.lat],
      };
    }

    const report = this.reportRepository.create(reportData);
    const savedReport = await this.reportRepository.save(report);

    // 2. Actualizar el estado del Cliente y LIBERAR al trabajador
    // Verificamos si el cliente existe antes de actualizar (Evitar Foreign Key error)
    const clientExists = await this.clientRepository.findOne({ where: { id: payload.client_id } });
    
    if (clientExists) {
        await this.clientRepository.update(payload.client_id, {
          status: payload.new_status || 'visitado',
          current_worker: null as any,
        });
    } else {
        console.warn(`[ReportsService] Client ID ${payload.client_id} not found. Skipping client update.`);
    }

    // 3. Actualizar información crediticia si viene en el payload y tiene datos
    if (payload.credit_info && Object.keys(payload.credit_info).length > 0) {
      const creditInfo = await this.creditRepository.findOne({ where: { client_id: payload.client_id } });
      const newCreditInfo = creditInfo || this.creditRepository.create({ client_id: payload.client_id });
      
      // Scrub dates to avoid "invalid input syntax for type date"
      const scrubbedInfo = { ...payload.credit_info };
      Object.keys(scrubbedInfo).forEach(key => {
        const lowerKey = key.toLowerCase();
        if (lowerKey.includes('fecha') || lowerKey.includes('fec_') || lowerKey.includes('date')) {
          scrubbedInfo[key] = this.parseDate(scrubbedInfo[key]);
        }
      });

      // Solo realizar save si hay cambios reales en los valores
      const hasChanges = Object.keys(scrubbedInfo).some(key => newCreditInfo[key] !== scrubbedInfo[key]);
      if (hasChanges) {
        Object.assign(newCreditInfo, scrubbedInfo);
        await this.creditRepository.save(newCreditInfo);
      }
    }

    // Emitir evento en tiempo real para actualizar Dashboard y Otros Apps
    this.eventsGateway.emitReportUpdate(savedReport);
    return savedReport;
  }
}
